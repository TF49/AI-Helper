//! Read only the required resources from the matching official Cursor build.
//! The expected digests always come from the installed bundle, never the ZIP.
use base64::{engine::general_purpose::STANDARD_NO_PAD, Engine};
use reqwest::{blocking::Client, header, redirect::Policy, StatusCode};
use std::{
    collections::HashMap,
    io::{self, Read, Seek, SeekFrom},
    path::Path,
    time::{Duration, Instant},
};

const PRODUCT: &str = "product.json";
const DESKTOP: &str = "out/vs/workbench/workbench.desktop.main.js";
const GLASS: &str = "out/vs/workbench/workbench.glass.main.js";
const MIB: u64 = 1024 * 1024;

fn manifest(root: &Path) -> Result<plist::Value, String> {
    let path = root.join("Contents/_CodeSignature/CodeResources");
    plist::Value::from_file(path).map_err(|e| format!("读取 Cursor 签名资源清单失败：{e}"))
}

fn expected(resources: &plist::Value, relative: &str) -> Result<String, String> {
    if !matches!(relative, PRODUCT | DESKTOP | GLASS) {
        return Err("不支持还原此 Cursor 文件".into());
    }
    resources
        .as_dictionary()
        .and_then(|d| d.get("files2")?.as_dictionary())
        .and_then(|d| d.get(&format!("Resources/app/{relative}"))?.as_dictionary())
        .and_then(|d| d.get("hash2")?.as_data())
        .filter(|hash| hash.len() == 32)
        .map(|hash| STANDARD_NO_PAD.encode(hash))
        .ok_or_else(|| format!("Cursor 签名资源清单缺少 {relative} 的 SHA-256 校验值"))
}

pub(super) fn checksum(root: &Path, relative: &str) -> Result<String, String> {
    expected(&manifest(root)?, relative)
}

fn package_url(root: &Path, product: &serde_json::Value) -> Result<String, String> {
    let commit = product
        .get("realCommit")
        .or_else(|| product.get("commit"))
        .and_then(|v| v.as_str())
        .filter(|s| s.len() == 40 && s.bytes().all(|c| c.is_ascii_hexdigit()))
        .ok_or("Cursor 版本标识无效，无法确定同版官方安装包")?;
    // A Mac with Apple silicon may have the Intel build installed.
    let mut magic = [0; 8];
    let _ = std::fs::File::open(root.join("Contents/MacOS/Cursor"))
        .and_then(|mut f| f.read_exact(&mut magic));
    let arch = match magic {
        [0xcf, 0xfa, 0xed, 0xfe, 7, 0, 0, 1] => "x64",
        [0xcf, 0xfa, 0xed, 0xfe, 12, 0, 0, 1] => "arm64",
        _ if cfg!(target_arch = "aarch64") => "arm64",
        _ => "x64",
    };
    Ok(format!(
        "https://downloads.cursor.com/production/{commit}/darwin/{arch}/Cursor-darwin-{arch}.zip"
    ))
}

// ZIP seeks to the end for its directory, then to each requested entry.
// Cache one window, with a hard cap on both total transfer and elapsed time.
struct RemoteZip {
    client: Client,
    url: String,
    size: u64,
    pos: u64,
    start: u64,
    data: Vec<u8>,
    requests_left: u8,
    deadline: Instant,
}

impl RemoteZip {
    fn open(url: String) -> Result<Self, String> {
        let client = Client::builder()
            .https_only(true)
            .redirect(Policy::none())
            .no_gzip()
            .no_deflate()
            .no_brotli()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .build()
            .map_err(|e| e.to_string())?;
        let response = client
            .head(&url)
            .send()
            .map_err(|e| format!("无法获取同版 Cursor 安装包：{e}"))?;
        if response.status() != StatusCode::OK {
            return Err(format!(
                "同版 Cursor 安装包不可用（HTTP {}）",
                response.status()
            ));
        }
        let size = response
            .headers()
            .get(header::CONTENT_LENGTH)
            .and_then(|h| h.to_str().ok()?.parse::<u64>().ok())
            .filter(|n| (1..=768 * MIB).contains(n))
            .ok_or("Cursor 安装包大小无效")?;
        Ok(Self {
            client,
            url,
            size,
            pos: 0,
            start: 0,
            data: Vec::new(),
            requests_left: 16,
            deadline: Instant::now() + Duration::from_secs(180),
        })
    }
}

impl Seek for RemoteZip {
    fn seek(&mut self, from: SeekFrom) -> io::Result<u64> {
        self.pos = match from {
            SeekFrom::Start(n) => Some(n),
            SeekFrom::End(n) => self.size.checked_add_signed(n),
            SeekFrom::Current(n) => self.pos.checked_add_signed(n),
        }
        .filter(|pos| *pos <= self.size)
        .ok_or_else(|| io::Error::other("Cursor 安装包偏移无效"))?;
        Ok(self.pos)
    }
}

impl Read for RemoteZip {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.pos == self.size || buf.is_empty() {
            return Ok(0);
        }
        if !(self.start..self.start + self.data.len() as u64).contains(&self.pos) {
            if self.requests_left == 0 || Instant::now() >= self.deadline {
                return Err(io::Error::other("下载 Cursor 官方文件超时或超过流量上限"));
            }
            self.requests_left -= 1;
            const WINDOW: u64 = 8 * MIB;
            let start = self.pos.min(self.size.saturating_sub(WINDOW));
            let end = (start + WINDOW).min(self.size) - 1;
            let response = self
                .client
                .get(&self.url)
                .header(header::RANGE, format!("bytes={start}-{end}"))
                .send()
                .map_err(io::Error::other)?;
            let expected = format!("bytes {start}-{end}/{}", self.size);
            if response.status() != StatusCode::PARTIAL_CONTENT
                || response
                    .headers()
                    .get(header::CONTENT_RANGE)
                    .is_none_or(|range| range != expected.as_str())
            {
                return Err(io::Error::other(format!(
                    "Cursor 官方安装包分段响应无效（HTTP {}）",
                    response.status()
                )));
            }
            let length = end - start + 1;
            self.data.clear();
            response.take(length + 1).read_to_end(&mut self.data)?;
            if self.data.len() as u64 != length {
                return Err(io::Error::other("Cursor 安装包分段长度不匹配"));
            }
            self.start = start;
        }
        let n = (&self.data[(self.pos - self.start) as usize..]).read(buf)?;
        self.pos += n as u64;
        Ok(n)
    }
}

fn verified_files(
    source: impl Read + Seek,
    digests: &[(&str, String)],
) -> Result<HashMap<String, Vec<u8>>, String> {
    let mut zip =
        zip::ZipArchive::new(source).map_err(|e| format!("读取 Cursor 官方安装包目录失败：{e}"))?;
    let mut result = HashMap::new();
    for (relative, digest) in digests {
        let entry = zip
            .by_name(&format!("Cursor.app/Contents/Resources/app/{relative}"))
            .map_err(|e| format!("无法读取 Cursor 官方文件 {relative}：{e}"))?;
        let limit = if *relative == PRODUCT {
            2 * MIB
        } else {
            96 * MIB
        };
        if !entry.is_file() || entry.size() > limit || entry.compressed_size() > limit {
            return Err(format!("Cursor 官方文件 {relative} 类型或大小不符"));
        }
        let size = entry.size() as usize;
        let mut bytes = Vec::with_capacity(size);
        entry
            .take(size as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|e| format!("读取 Cursor 官方文件 {relative} 失败：{e}"))?;
        if bytes.len() != size || super::patcher::compute_file_checksum(&bytes) != *digest {
            return Err(format!(
                "Cursor 官方文件 {relative} 与本机签名清单不匹配，已停止恢复"
            ));
        }
        result.insert(relative.to_string(), bytes);
    }
    Ok(result)
}

pub(super) fn download(
    root: &Path,
    product: &serde_json::Value,
    files: &[&str],
) -> Result<HashMap<String, Vec<u8>>, String> {
    if files.is_empty() {
        return Ok(HashMap::new());
    }
    let url = package_url(root, product)?;
    let resources = manifest(root)?;
    let digests = files
        .iter()
        .map(|&file| Ok((file, expected(&resources, file)?)))
        .collect::<Result<Vec<_>, String>>()?;
    verified_files(RemoteZip::open(url)?, &digests)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::{Cursor, Write};

    #[test]
    fn fixed_url_and_allowed_paths_fail_closed() {
        let root = tempfile::tempdir().unwrap();
        let commit = "a".repeat(40);
        let version = json!({"realCommit":commit, "commit":"b".repeat(40)});
        assert!(package_url(root.path(), &version)
            .unwrap()
            .starts_with(&format!(
                "https://downloads.cursor.com/production/{commit}/darwin/"
            )));
        for invalid in ["", "../", "aabb", &"x".repeat(40)] {
            assert!(
                package_url(root.path(), &json!({"realCommit":invalid, "commit":commit})).is_err()
            );
        }
        assert!(expected(&plist::Value::Boolean(true), "../product.json").is_err());
        assert!(download(root.path(), &json!({}), &[]).unwrap().is_empty());
    }

    #[test]
    fn checks_each_resource_before_returning_any_bytes() {
        let mut archive = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for name in [PRODUCT, DESKTOP] {
            archive
                .start_file(
                    format!("Cursor.app/Contents/Resources/app/{name}"),
                    zip::write::SimpleFileOptions::default(),
                )
                .unwrap();
            archive.write_all(name.as_bytes()).unwrap();
        }
        let zip = archive.finish().unwrap();
        let mut digests = [PRODUCT, DESKTOP].map(|name| {
            (
                name,
                super::super::patcher::compute_file_checksum(name.as_bytes()),
            )
        });
        assert_eq!(
            verified_files(zip.clone(), &digests).unwrap()[PRODUCT],
            PRODUCT.as_bytes()
        );
        digests[1].1.clear();
        assert!(verified_files(zip, &digests).is_err());
    }

    #[test]
    #[ignore = "requires a local official Cursor ZIP fixture"]
    fn check_official_cursor_fixture() {
        let file =
            std::fs::File::open(std::env::var_os("AI_HELPER_CURSOR_ZIP_FIXTURE").unwrap()).unwrap();
        let mut zip = zip::ZipArchive::new(file).unwrap();
        let root = tempfile::tempdir().unwrap();
        let relative = "Contents/_CodeSignature/CodeResources";
        let path = root.path().join(relative);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        io::copy(
            &mut zip.by_name(&format!("Cursor.app/{relative}")).unwrap(),
            &mut std::fs::File::create(path).unwrap(),
        )
        .unwrap();
        let files = [PRODUCT, DESKTOP, GLASS];
        let sums = files.map(|name| (name, checksum(root.path(), name).unwrap()));
        let archive = verified_files(zip.into_inner(), &sums).unwrap();
        if std::env::var_os("AI_HELPER_VERIFY_CURSOR_DOWNLOAD").is_some() {
            let product = serde_json::from_slice(&archive[PRODUCT]).unwrap();
            let remote = download(root.path(), &product, &files).unwrap();
            assert!(remote == archive);
        }
    }
}
