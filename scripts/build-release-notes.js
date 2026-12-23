import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import MarkdownIt from 'markdown-it';

const releases = new URL('../docs/releases/', import.meta.url);
const output = new URL('../website/assets/release-notes.js', import.meta.url);
const markdown = new MarkdownIt({ html: false, breaks: true });
const versions = new Intl.Collator('en', { numeric: true });

function plain(text) {
  return text.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*~\x60]|\p{Extended_Pictographic}|\p{Regional_Indicator}|[\u200d\ufe0f]/gu, '')
    .replace(/\s+/g, ' ').trim();
}

function readNote(file, current, releaseDate) {
  const tag = file.slice(0, -3);
  const source = readFileSync(new URL(file, releases), 'utf8').trim().replace(/\r\n/g, '\n');
  const lines = source.split('\n').map(line => plain(line.replace(/^[#>\s-]+/, ''))).filter(Boolean);
  const meta = lines.slice(0, 6);
  const date = meta.join('\n').match(/发布日期[^\d\n]*(\d{4})\s*[-年./]\s*(\d{1,2})\s*[-月./]\s*(\d{1,2})/);
  const topic = meta.find(line => /^(本期主题|版本代号)[：:\s]/.test(line));
  const overview = meta.find(line => /^(更新速览|核心关键词|更新类型)[：:\s]/.test(line));
  const content = lines.filter(line => !/^(AI Helper v|发布日期|版本代号|本期主题|版本标签|标签|核心关键词|更新速览|What's Changed|Downloads|---)/i.test(line));
  const headline = lines[0]?.split('——')[1]?.trim();
  const heading = source.match(/^### (.+)$/m)?.[1];
  const title = topic?.replace(/^(本期主题|版本代号)[：:\s]+/, '') || headline ||
    (heading && plain(heading).replace(/^\d+\.\s*/, '')) || content[0] || '版本更新';
  const summary = overview?.replace(/^(更新速览|核心关键词|更新类型)[：:\s]+/, '') ||
    content.find(line => line !== title && line.length > 12) || '';

  const body = source.replace(/^# .*?\n+/, headline ? '## ' + headline + '\n\n' : '')
    .replace(/^> \[!(TIP|IMPORTANT|WARNING|NOTE|CAUTION)\]\s*$/gm, '>');
  return {
    tag,
    date: date ? date.slice(1).map(part => part.padStart(2, '0')).join('-') : tag === current ? releaseDate : '',
    title,
    summary,
    html: markdown.render(body),
  };
}

// 按需加载普通脚本，兼容直接打开 website/index.html 的本地预览。
export function buildReleaseNotes(current, releaseDate) {
  const notes = readdirSync(releases)
    .filter(file => /^v\d+\.\d+\.\d+\.md$/.test(file) && versions.compare(file.slice(0, -3), current) <= 0)
    .sort((a, b) => versions.compare(b, a))
    .map(file => readNote(file, current, releaseDate));
  const script = '// Generated from docs/releases by pnpm sync:web\nwindow.releaseNotes = [\n' +
    notes.map(note => JSON.stringify(note)).join(',\n') + '\n];\n';
  writeFileSync(output, script);
  console.log('[sync-website] 已生成 ' + notes.length + ' 份产品更新');
  return createHash('sha256').update(script).digest('hex').slice(0, 12);
}
