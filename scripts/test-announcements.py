"""Run after pnpm build:renderer. Uses isolated loopback-only MySQL and HTTP servers."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit
import os, secrets, shutil, socket, subprocess, tempfile, time, json
from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / '.tooling/playwright/announcements'
ART.mkdir(exist_ok=True, parents=True)
VERSION = json.loads((ROOT / 'package.json').read_text(encoding='utf8'))['version']
ADMIN = '/api/admin/announcements'
PUBLIC = '/api/announcements?platform=windows&version=' + VERSION


def port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


def wait_listen(proc, number):
    for _ in range(150):
        if proc.poll() is not None:
            raise RuntimeError('test instance failed to start')
        try:
            with socket.create_connection(('127.0.0.1', number), timeout=.2):
                return
        except OSError:
            time.sleep(.15)
    raise TimeoutError(number)


def stop(proc):
    if proc and proc.poll() is None:
        proc.terminate()
        proc.wait(timeout=15)


class Static(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def verify(pw, base, password, renderer):
    req = pw.request.new_context(base_url=base)
    for method in ('GET', 'POST', 'PUT', 'DELETE'):
        endpoint = ADMIN + ('/invalid' if method in ('PUT', 'DELETE') else '')
        assert req.fetch(endpoint, method=method).status == 401
    login = req.post('/api/auth/login', data=dict(username='tester', password=password))
    assert login.ok, login.text()
    auth = {'Authorization': 'Bearer ' + login.json()['token']}

    def mutation(data, method='POST', item=None, status=None):
        url = ADMIN
        if item:
            url += '/' + item['id']
            data = dict(data, revision=item['revision'])
        result = req.fetch(url, method=method, data=data, headers=auth)
        assert result.status == status if status else result.ok, result.text()
        return result.json()

    def feed(url=PUBLIC):
        result = req.get(url)
        assert result.ok, result.text()
        return result.json()['items']

    headers = {'Origin':'http://tauri.localhost'}
    preflight = req.fetch(PUBLIC, method='OPTIONS', headers={**headers,
        'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'If-None-Match'})
    assert preflight.headers['access-control-allow-origin'] == '*'
    assert 'if-none-match' in preflight.headers['access-control-allow-headers'].lower()
    public_headers = req.get(PUBLIC, headers=headers).headers
    assert public_headers['access-control-allow-origin'] == '*'
    assert 'etag' in public_headers['access-control-expose-headers'].lower()
    assert feed() == []
    test = dict(title='定时测试', body='公告正文', state='published')
    mutation(dict(test, url='http://localhost/', button='详情'), status=400)
    mutation(dict(test, minVersion='2.0.0', maxVersion='1.0.0'), status=400)
    mac = mutation(dict(test, platform='macos', minVersion='1.0.9', maxVersion='1.0.100', versions=['1.0.93']))
    assert not feed('/api/announcements?platform=windows&version=1.0.93')
    assert not feed('/api/announcements?platform=macos&version=1.0.92')
    assert feed('/api/announcements?platform=macos&version=1.0.93')[0]['id'] == mac['id']
    mutation({}, 'DELETE', mac)
    future = int(time.time()*1000) + 1100
    timed = mutation(dict(test, publishAt=future, expiresAt=future+1800, minVersion='1.0.9', maxVersion='1.0.100'))
    assert not feed()
    time.sleep(1.25)
    assert not feed('/api/announcements?platform=windows&version=1.0.8')
    assert not feed('/api/announcements?platform=windows&version=1.0.101')
    assert feed('/api/announcements?platform=windows&version=1.0.100')
    result = req.get(PUBLIC)
    assert result.json()['items'][0]['id'] == timed['id']
    conditional = {'If-None-Match': result.headers['etag']}
    assert req.get(PUBLIC, headers=conditional).status == 304
    time.sleep(1.85)
    assert req.get(PUBLIC, headers=conditional).json()['items'] == []
    print('PASS auth, input validation, platform, exact/range versions, schedule, expiry, ETag')
    browser = pw.chromium.launch(executable_path=os.getenv('TEST_CHROMIUM'))
    context = browser.new_context(viewport={'width': 1040, 'height': 680}, service_workers='block')
    context.set_default_timeout(5500)
    requests = []
    responses = []
    offline = False

    def route(r):
        url = urlsplit(r.request.url)
        if url.netloc == 'helper.bob-api.com' and url.path == '/api/announcements':
            requests.append(url.query)
            if offline:
                return r.abort()
            response = r.fetch(url=base + url.path + '?' + url.query)
            responses.append(response.status)
            return r.fulfill(response=response)
        if url.hostname == '127.0.0.1':
            return r.continue_()
        r.abort()  # No telemetry, updates, GitHub or production requests.

    context.route('**/*', route)
    admin = context.new_page()
    admin.on('pageerror', lambda exc: print('ADMIN', exc))
    admin.goto(base+'/announcement-admin/')
    admin.fill('[name=username]', 'tester')
    admin.fill('[name=password]', password)
    admin.click('#login button')
    admin.click('#new')
    admin.fill('[name=title]', '普通测试')
    admin.fill('[name=body]', '## 测试内容\n**说明**\n<b>纯文本</b>')
    admin.press('[name=title]', 'Enter')
    admin.click('#preview')
    expect(admin.locator('dialog strong')).to_have_text('说明')
    expect(admin.locator('dialog b')).to_have_count(0)
    admin.click('#close')
    admin.click('#draft')
    expect(admin.locator('article').first).to_contain_text('草稿')
    assert not feed()
    admin.locator('article').first.get_by_text('发布', exact=True).click()
    admin.click('#publish')
    expect(admin.locator('article').first).to_contain_text('生效中')
    admin.locator('article').first.get_by_text('历史记录').click()
    expect(admin.locator('#detail section')).to_have_count(2)
    admin.click('#close')
    admin.locator('article').first.get_by_text('编辑').click()
    admin.fill('[name=body]', '正文修改')
    admin.click('#publish')
    expect(admin.locator('#library')).to_be_visible()
    assert feed()[0]['body'] == '正文修改'
    admin.screenshot(path=ART/'admin.png')
    client = context.new_page()
    client.on('pageerror', lambda exc: print('CLIENT', exc))
    client.add_init_script("""localStorage.setItem('ai_helper_preview_scenario','{"loggedIn":true}');
    localStorage.setItem('ai_helper_read_announcement_id','v1.0.65');""")
    client.goto(renderer)
    bell = client.locator('[title="公告中心"]')
    dialog = client.get_by_role('dialog')

    def badge(n):
        expect(bell).to_have_attribute('aria-label', f'公告中心，{n} 条未读')

    def no_popup():
        client.wait_for_timeout(1200)
        expect(dialog).to_have_count(0)

    def refresh():
        bell.click()
        with client.expect_response('**/api/announcements?*'):
            client.get_by_label('刷新公告').click()
        client.keyboard.press('Escape')

    badge(1)
    no_popup()
    bell.click()
    expect(dialog).to_contain_text('v1.0.65')
    expect(dialog).to_contain_text('普通测试')
    client.wait_for_timeout(300)
    client.screenshot(path=ART/'center.png')
    client.keyboard.press('Escape')
    print('PASS admin login, draft, preview, history, publish, unread, migration')
    admin.click('#new')
    admin.select_option('[name=type]', 'important')
    admin.fill('[name=title]', '重要测试')
    admin.fill('[name=body]', '## 重要内容\n**服务时间** 请留意。')
    admin.set_viewport_size({'width':390, 'height':844})
    admin.emulate_media(color_scheme='dark')
    assert admin.evaluate('document.documentElement.scrollWidth <= innerWidth')
    admin.screenshot(path=ART/'mobile.png',full_page=True)
    admin.click('#publish')
    expect(admin.locator('article').first).to_contain_text('重要测试')
    client.reload()
    expect(dialog).to_contain_text('重要测试')
    client.wait_for_timeout(300)
    client.screenshot(path=ART/'important.png')
    dialog.get_by_text('标记已读').click()
    badge(1)
    client.reload()
    badge(1)
    no_popup()
    current = req.get(ADMIN, headers=auth).json()['items'][0]
    changed = mutation(dict(current,title='修订测试'), 'PUT',current)
    mutation(current, 'PUT',current,409)
    refresh()
    no_popup()
    badge(1)
    again = mutation(dict(changed,remind=True),'PUT',changed)
    refresh()
    expect(dialog).to_contain_text('修订测试')
    dialog.get_by_text('1 小时后提醒').click()
    client.reload()
    badge(2)
    no_popup()
    print('PASS important popup, read persistence, edit conflict, reminder, snooze, mobile dark mode')
    client.get_by_text('预览用户',exact=True).first.click()
    client.get_by_text('系统设置与偏好',exact=True).click()
    switch = client.get_by_label('新公告弹窗')
    switch.focus()
    switch.press('Space')
    expect(switch).not_to_be_checked()
    urgent = mutation(dict(test,title='紧急测试',type='urgent',auto=True))
    refresh()
    badge(3)
    no_popup()
    offline = True
    client.reload()
    badge(3)
    no_popup()
    bell.click()
    expect(dialog).to_contain_text('紧急测试')
    expect(dialog).to_contain_text('本地缓存')
    dialog.get_by_text('全部已读').click()
    badge(0)
    client.keyboard.press('Escape')
    offline = False
    mutation(dict(state='withdrawn'),'PUT',urgent)
    mutation({},'DELETE',again)
    refresh()
    bell.click()
    expect(dialog).not_to_contain_text('紧急测试')
    expect(dialog).not_to_contain_text('修订测试')
    assert len(feed())==1
    platform = 'macos' if client.evaluate('/mac/i.test(navigator.platform)') else 'windows'
    assert requests and all('platform='+platform in q and 'version='+VERSION in q for q in requests), requests
    client.keyboard.press('Escape')
    assert 304 in responses, responses
    client.get_by_text('预览用户',exact=True).first.click()
    client.get_by_text('系统设置与偏好',exact=True).click()
    switch.focus()
    switch.press('Space')
    expect(switch).to_be_checked()
    mutation(dict(test,title='低优先级',type='urgent',priority=1,auto=True))
    mutation(dict(test,title='置顶测试',type='important',pinned=True,auto=True))
    refresh()
    expect(dialog).to_contain_text('置顶测试')
    dialog.get_by_text('标记已读').click()
    no_popup()
    badge(1)
    print('PASS priority and single popup')
    offline = True
    client.reload()
    badge(1)
    no_popup()
    bell.click()
    expect(dialog).to_contain_text('低优先级')
    client.keyboard.press('Escape')
    offline = False
    client.evaluate("window.dispatchEvent(new Event('online'))")
    expect(dialog).to_contain_text('低优先级')
    client.keyboard.press('Escape')
    print('PASS offline cache suppresses stale popup, reconnect confirms delivery')
    client.clock.install()
    client.reload()
    expect(dialog).to_contain_text('低优先级')
    dialog.get_by_text('标记已读').click()
    badge(0)
    before = len(requests)
    mutation(dict(test,title='轮询测试'))
    client.clock.fast_forward(9*60000)
    assert len(requests)==before
    client.clock.fast_forward(61000)
    badge(1)
    before = len(requests)
    mutation(dict(test,title='恢复测试'))
    client.evaluate("window.dispatchEvent(new Event('focus'))")
    assert len(requests)==before
    client.evaluate('''() => {const original=Date.now; Date.now=()=>original()+610000;
        window.dispatchEvent(new Event("focus"))}''')
    badge(2)
    print('PASS ten minute polling and foreground refresh')
    req.post('/api/auth/logout',headers=auth)
    assert req.get(ADMIN, headers=auth).status == 401
    print('PASS popup switch, offline startup, mark all, withdrawal, deletion, logout')
    browser.close()


def main():
    assert (ROOT/'dist/index.html').exists()
    server = ThreadingHTTPServer(('127.0.0.1',0),partial(Static,directory=str(ROOT/'dist')))
    Thread(target=server.serve_forever,daemon=True).start()
    with tempfile.TemporaryDirectory(prefix='ai-helper-notices-') as tmp:
        dbport, apiport = port(),port()
        mysql=[shutil.which('mysqld'),'--no-defaults','--datadir='+str(Path(tmp)/'mysql'),'--console']
        if os.name != 'nt':
            mysql.append('--socket='+str(Path(tmp)/'mysql.sock'))
        subprocess.run(mysql+['--initialize-insecure'],cwd=tmp,check=True)
        db=api=None
        try:
            db=subprocess.Popen(mysql+(['--no-monitor'] if os.name=='nt' else [])+['--bind-address=127.0.0.1','--mysqlx=OFF','--port='+str(dbport)],cwd=tmp,stderr=subprocess.PIPE)
            wait_listen(db,dbport)
            password=secrets.token_urlsafe(28)
            env=dict(os.environ,ADMIN_USERNAME='tester',ADMIN_PASSWORD=password,SESSION_SECRET=secrets.token_hex(32),
                     CORS_ORIGIN='https://monitor.example.test',DB_USER='root',DB_PASSWORD='',DB_HOST='127.0.0.1',DB_NAME='test_announcements',
                     PORT=str(apiport),DB_PORT=str(dbport),NODE_ENV='production',HOST='127.0.0.1')
            api=subprocess.Popen(['node',str(ROOT/'server/server.js')],cwd=tmp,env=env)
            wait_listen(api,apiport)
            with sync_playwright() as pw:
                verify(pw, 'http://127.0.0.1:'+str(apiport),password,'http://127.0.0.1:'+str(server.server_port))
        finally:
            stop(api)
            if db and db.poll() is None:
                subprocess.run(['mysqladmin','--no-defaults','-h127.0.0.1','-uroot','-P'+str(dbport),'shutdown'],timeout=15)
                db.wait(timeout=15)
            server.shutdown()


if __name__ == '__main__':
    main()
