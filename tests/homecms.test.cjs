// Integration fixtures live only in tests; the application never imports them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const files = new Set(['index.html', 'app.js', 'search-widget.js', 'style.css']);
const server = http.createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1) || 'index.html';
    if (!files.has(name)) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html');
    res.end(fs.readFileSync(path.join(root, name)));
});
const widget = (id, type, extra = {}) => ({ id, type, active: true, order: 0, columns: 12, title: id, ...extra });
const asset = (id, extra = {}) => ({ node_id: id, name: `Ativo ${id}`, type: 'file', mime: 'application/pdf', extension: 'pdf', filesize: 1024, renditions: [], ...extra });
(async () => {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch({ headless: true, ...(process.env.BROWSER_EXECUTABLE ? { executablePath: process.env.BROWSER_EXECUTABLE } : {}) });
    let checks = 0;
    async function session(options = {}) {
        const page = await browser.newPage(); page.setDefaultTimeout(15000); const calls = [], errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.route('**/*', async route => {
            const request = route.request(); const url = new URL(request.url());
            if (url.origin === base) return route.continue();
            if (!['api.local', 'node.external.test', 'content.external.test', 'job.external.test', 'override.external.test'].includes(url.hostname)) return route.abort();
            calls.push({ host: url.hostname, path: url.pathname, query: url.searchParams, method: request.method(), body: request.postDataJSON() });
            let response;
            if (options.handle) response = await options.handle(url, request, calls);
            if (response === undefined) {
                if (url.pathname.startsWith('/enabler/node/')) response = { items: [{ enabler_id: 134, enabler_type: 'home_setup', aspect_key: 'original-key', title: 'Home', enabler_params: JSON.stringify({ api: options.api, layout: options.layout || [], css: '.custom { color: red; }', theme: { primaryColor: '#1d4ed8' }, navigation: options.navigation === undefined ? { contents_application_id: 17, jobs_application_id: 23 } : options.navigation }) }] };
                else if (url.pathname.endsWith('/action')) response = ['configure-layout'];
                else if (url.pathname.startsWith('/file/')) response = options.rows || [];
                else if (url.pathname === '/job') response = { items: [] };
                else if (url.pathname.startsWith('/job/')) response = { job_id: Number(url.pathname.split('/').pop()), fields: {} };
                else if (url.pathname.startsWith('/entry/list/')) response = { entries: [] };
                else if (url.pathname.startsWith('/entry/')) response = asset(Number(url.pathname.split('/').pop()));
                else if (url.pathname.startsWith('/rendition/')) response = [];
                else if (url.pathname === '/search') response = { items: [] };
                else if (url.pathname === '/enabler/134') response = null;
                else throw new Error(`Unexpected API request: ${url}`);
            }
            if (response?.httpError) return route.fulfill({ status: response.httpError, body: '{}' });
            return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(response) });
        });
        await page.goto(`${base}/index.html${options.noToken ? '' : '?token=test-only&homeAssetID=900&serverAddress=http%3A%2F%2Fapi.local&hideHeader=false' + (options.query || '')}`);
        return { page, calls, errors, async done() { assert.deepEqual(errors, []); await page.close(); checks++; } };
    }
    try {
        {
            const s = await session({ noToken: true });
            await s.page.getByText('Informe token e homeAssetID', { exact: false }).first().waitFor();
            assert.equal(s.calls.length, 0);
            assert.equal(await s.page.locator('.dashboard-section').count(), 0);
            assert.equal(await s.page.locator('#floating-settings-btn').isVisible(), false);
            await s.done();
        }
        {
            const s = await session({ layout: [widget('consulta', 'search'), widget('pdfs', 'search')], rows: [
                { widget_id: 'consulta', node_id: 10 }, { widget_id: 'pdfs', node_id: 20, term: 'pdf', show_input: false }
            ], handle(url) { if (url.pathname === '/search') return { items: [asset(55, { name: '<img src=x onerror=alert(1)>.pdf', tenant_id: 8 })] }; } });
            await s.page.locator('#section-dom-pdfs .search-result').waitFor();
            assert.equal(s.calls.filter(call => call.path === '/search').length, 1);
            assert.equal(s.calls.find(call => call.path === '/search').query.get('filters[base_node_id]'), '20');
            await s.page.locator('#search-input-consulta').fill('png & aprovação');
            await s.page.locator('#section-dom-consulta button[type=submit]').click();
            await s.page.locator('#section-dom-consulta .search-result').waitFor();
            assert.equal(s.calls.filter(call => call.path === '/search')[1].query.get('term'), 'png & aprovação');
            assert.equal(s.calls.filter(call => call.path === '/search')[1].query.get('filters[base_node_id]'), '10');
            assert.equal(await s.page.locator('.search-result-info img').count(), 0);
            if (process.env.SCREENSHOT_PATH) await s.page.screenshot({ path: process.env.SCREENSHOT_PATH, fullPage: true });
            assert.match(await s.page.locator('#section-dom-consulta .search-result').getAttribute('href'), /content\/17\/actions\/entry\/info\/55$/);
            assert.equal(s.calls.filter(call => call.path.startsWith('/file/')).length, 1);
            await s.page.setViewportSize({ width: 390, height: 844 });
            const overflow = await s.page.evaluate(() => ({ width: innerWidth, scroll: document.documentElement.scrollWidth, elements: [...document.querySelectorAll('body *')].map(e => ({ tag: e.tagName, cls: e.className, right: e.getBoundingClientRect().right })).filter(e => e.right > innerWidth) }));
            assert.ok(overflow.scroll <= overflow.width, JSON.stringify(overflow));
            await s.done();
        }
        {
            const s = await session({ layout: [widget('invalid', 'search', { term: 'pdf' })] });
            await s.page.getByText('Configure o node_id', { exact: false }).waitFor();
            assert.equal(s.calls.some(call => call.path === '/search'), false); await s.done();
        }
        {
            let failed = true;
            const s = await session({ layout: [widget('search', 'search', { node_id: 10, term: 'pdf' }), widget('jobs', 'jobs')], handle(url) { if (url.pathname === '/search') return failed ? { httpError: 403 } : { items: [] }; } });
            await s.page.locator('#section-dom-search .widget-error').waitFor();
            assert.match(await s.page.locator('#section-dom-search').innerText(), /403/);
            assert.match(await s.page.locator('#section-dom-jobs').innerText(), /Nenhum conteúdo/);
            failed = false; await s.page.locator('[data-search-retry]').click();
            await s.page.getByText('Nenhum resultado para', { exact: false }).waitFor(); await s.done();
        }
        {
            const s = await session({ layout: [widget('date', 'search', { node_id: 10, term: 'pdf', sort: 'newest' })], handle(url) {
                if (url.pathname === '/search') return { entries: [asset(1, { created_at: null }), asset(2, { created_at: '2024-01-01 10:00:00+0000' }), asset(3, { created_at: '2026-01-01 10:00:00+0000' })] };
            } });
            await s.page.locator('.search-result').first().waitFor();
            assert.deepEqual(await s.page.locator('.search-result h3').allTextContents(), ['Ativo 3', 'Ativo 2', 'Ativo 1']); await s.done();
        }
        {
            const s = await session({ layout: [widget('search', 'search', { node_id: 10 })], handle: async url => {
                if (url.pathname === '/search') { if (url.searchParams.get('term') === 'slow') await new Promise(r => setTimeout(r, 500)); return [asset(1, { name: url.searchParams.get('term') })]; }
            } });
            await s.page.locator('#search-input-search').fill('slow'); await s.page.locator('button[type=submit]').click();
            await s.page.locator('#search-input-search').fill('fast'); await s.page.locator('button[type=submit]').click();
            await s.page.locator('.search-result h3').waitFor();
            assert.equal(await s.page.locator('.search-result h3').innerText(), 'fast');
            await new Promise(r => setTimeout(r, 600));
            assert.equal(await s.page.locator('.search-result h3').innerText(), 'fast'); await s.done();
        }
        {
            const s = await session({ layout: [widget('dam', 'dam'), widget('jobs', 'jobs')], handle(url) { if (url.pathname.startsWith('/file/')) return { unexpected: 'shape' }; } });
            await s.page.locator('#section-dom-dam .widget-error').waitFor();
            await s.page.getByText('Carregamento parcial', { exact: true }).first().waitFor();
            await s.page.locator('#section-dom-jobs .widget-error').waitFor();
            assert.equal(s.calls.some(call=>call.path === '/job'),false); await s.done();
        }
        {
            const layout = ['header', 'spotlight', 'miniblog', 'dam', 'folders', 'automations', 'jobs'].map((type, i) => widget(type, type, { order: i }));
            const rows = layout.filter(item => item.type !== 'jobs').map(item => ({ widget_id: item.id, node_id: 22, title: "D'Ávila <marca>", text: 'Texto real', link: 'https://example.org/material' }));
            const s = await session({ layout, rows, handle(url) {
                if (url.pathname === '/job') return { items: [{ job_id: 9, job_title: 'Job real', fields: { status_title: 'Produzido', customer_title: 'Cliente real' }, job_folder_id: 300 }] };
                if (url.pathname.startsWith('/entry/list/')) return { entries: [asset(30), asset(31, { type: 'folder', name: 'Subpasta' })] };
            } });
            await s.page.locator('#section-dom-jobs .job-card').waitFor();
            await s.page.locator('#section-dom-dam .dam-card').waitFor();
            await s.page.locator('#section-dom-folders .folder-entry-item').first().waitFor();
            assert.equal(await s.page.locator('.widget-error').count(), 0);
            assert.equal(s.calls.filter(call => call.path === '/entry/22').length, 1);
            await s.page.locator('#toggle-config-btn').click();
            await s.page.locator('#save-config-btn').click();
            await s.page.getByText('Layout salvo no Jamworks.', { exact: true }).waitFor();
            const saved = s.calls.find(call => call.method === 'PUT');
            assert.equal(saved.body.enabler_type, 'home_setup'); assert.equal(saved.body.aspect_key, 'original-key');
            assert.equal(JSON.parse(saved.body.enabler_params).css, '.custom { color: red; }');
            await s.page.locator('#close-config-btn').click();
            await s.page.locator('[data-preview="30"]').click();
            await s.page.getByText('Abra o ativo no Contents para visualizar este formato.').waitFor();
            assert.equal(await s.page.locator('#modal-action-btn').innerText(), 'Abrir no Contents');
            await s.page.locator('#modal-close-btn').click();
            assert.equal(await s.page.locator('#floating-settings-btn').isVisible(), true);
            await s.done();
        }
        {
            const s = await session({ layout: [widget('jobs', 'jobs')], handle(url) { if (url.pathname.endsWith('/action')) return { httpError: 403 }; } });
            await s.page.getByText('Não foi possível verificar as permissões:', { exact: false }).waitFor();
            assert.equal(await s.page.locator('#toggle-config-btn').isVisible(), false); await s.done();
        }
        {
            const s = await session({ handle(url) { if (url.pathname.startsWith('/enabler/node/')) return { items: [{ enabler_type: 'home_setup', enabler_params: '{broken' }] }; } });
            await s.page.getByText('JSON inválido no enabler_params.', { exact: false }).first().waitFor();
            assert.equal(await s.page.locator('.dashboard-section').count(), 0); await s.done();
        }
        {
            const s = await session({ layout: [widget('links', 'automations')], rows: [{ widget_id: 'links', title: 'Sem destino', link: 'javascript:alert(1)' }] });
            await s.page.getByText('Link não configurado').waitFor();
            assert.equal(await s.page.locator('a.automation-card').getAttribute('href'), null); await s.done();
        }
        {
            const s = await session({ layout: [widget('search', 'search', { node_id: 10, term: 'pdf' })], handle: async url => {
                if (url.pathname === '/search') { await new Promise(r => setTimeout(r, 800)); return [asset(1)]; }
            } });
            await s.page.locator('[data-search-cancel]').dispatchEvent('click');
            await s.page.getByText('Busca cancelada.', { exact: true }).waitFor();
            await new Promise(r => setTimeout(r, 900));
            assert.equal(await s.page.locator('.search-result').count(), 0); await s.done();
        }
        {
            const s = await session({ layout: [widget('left', 'dam'), widget('right', 'dam')], rows: [
                { widget_id: 'left', node_id: 1 }, { widget_id: 'right', node_id: 1 }
            ] });
            await s.page.locator('#section-dom-left .dam-card').waitFor();
            await s.page.locator('#section-dom-right .dam-card').waitFor();
            await s.page.locator('#section-dom-left [data-filter="image"]').click();
            assert.equal(await s.page.locator('#section-dom-left .dam-card').count(), 0);
            assert.equal(await s.page.locator('#section-dom-right .dam-card').count(), 1); await s.done();
        }
        {
            const s = await session({ layout: [widget('hidden_search', 'search', { active: false })], rows: [{ widget_id: 'hidden_search', node_id: 42, term: 'pdf' }] });
            await s.page.locator('#toggle-config-btn').click();
            await s.page.locator('[data-toggle-widget="hidden_search"]').check();
            await s.page.getByText('Nenhum resultado para', { exact: false }).waitFor();
            assert.equal(s.calls.find(call => call.path === '/search').query.get('filters[base_node_id]'), '42'); await s.done();
        }
        {
            const s = await session({ navigation: {}, layout: [widget('search', 'search', { node_id: 10, term: 'pdf' })], handle(url) {
                if (url.pathname === '/search') return [asset(1, { tenant_id: 8 })];
            } });
            await s.page.locator('.search-result').waitFor();
            assert.equal(await s.page.locator('.search-result').getAttribute('href'), null);
            assert.match(await s.page.locator('#page-status').innerText(), /contents_application_id/); await s.done();
        }
        {
            const s = await session({ navigation: { contents_application_id: 99, jobs_application_id: 34, contents_base_url: 'https://portal.example.org' }, layout: [widget('search', 'search', { node_id: 10, term: 'png' })], handle(url) {
                if (url.pathname === '/search') return [asset(1, { type: 'folder', tenant_id: 8 })];
            } });
            await s.page.locator('.search-result').waitFor();
            assert.equal(await s.page.locator('.search-result').getAttribute('href'), 'https://portal.example.org/content/99/navigation/1'); await s.done();
        }
        {
            const s = await session({ layout: [widget('sheet_boolean', 'search')], rows: [{
                widget_id: 'sheet_boolean', node_id: '42', term: 'png', show_input: 'TRUE', auto_search: 'FALSE'
            }] });
            await s.page.locator('#search-input-sheet_boolean').waitFor();
            assert.equal(s.calls.some(call => call.path === '/search'), false);
            await s.page.locator('#section-dom-sheet_boolean button[type=submit]').click();
            await s.page.getByText('Nenhum resultado para', { exact: false }).waitFor();
            assert.equal(s.calls.filter(call => call.path === '/search').length, 1); await s.done();
        }
        {
            let active = 0, peak = 0, fail = true;
            const s = await session({layout:[widget('mine','jobs'),widget('other','jobs',{page_size:6})], rows:[{widget_id:'mine',status_ids:'30, 31',remove_view_only:'TRUE',page_size:'6',max_height:300}], async handle(url) {
                if(url.pathname === '/job') { const offset=Number(url.searchParams.get('offset')); return {total:8,items:Array.from({length:Math.min(6,8-offset)},(_,i)=>({job_id:i+offset+1,job_title:`Base ${i+offset+1}`}))}; }
                if(url.pathname.startsWith('/job/')) {
                    active++; peak=Math.max(peak,active); await new Promise(r=>setTimeout(r,100)); active--;
                    const id=Number(url.pathname.split('/').pop());
                    if(id===2 && fail) return {httpError:403};
                    return {job_id:id,job_title:`Detalhado ${id}`,job_folder_id:300+id,fields:{customer_title:'Cliente',campaign_title:'Campanha',status_title:'Aprovar',agencia_key:'Agência <segura>',instrucoes:'<img src=x onerror=alert(1)>',deadline:'2026-09-03 00:00:00+0000'}};
                }
            }});
            await s.page.locator('#section-dom-mine [data-job-card="6"] h3').filter({hasText:'Detalhado'}).waitFor();
            await s.page.locator('#section-dom-other [data-job-card="6"] h3').filter({hasText:'Detalhado'}).waitFor();
            assert.ok(peak<=4); assert.equal(s.calls.filter(c=>c.path==='/job/1').length,1);
            const query=s.calls.find(c=>c.path==='/job').query;
            assert.equal(query.get('filter[remove_view_only]'),'true'); assert.equal(query.get('filter[status_id]'),'30,31');
            assert.equal(await s.page.locator('#section-dom-mine .job-card').count(),6);
            assert.equal(await s.page.locator('#section-dom-mine .widget-scroll').evaluate(e=>e.clientHeight<=300 && e.scrollHeight>e.clientHeight),true);
            assert.equal(await s.page.locator('#section-dom-mine .job-deadline strong').first().innerText(),'03/09/2026');
            assert.equal(await s.page.locator('.job-enrichment img').count(),0);
            fail=false; await s.page.locator('#section-dom-mine [data-job-detail="2"]').click();
            await s.page.locator('#section-dom-mine [data-job-card="2"] h3').filter({hasText:'Detalhado'}).waitFor();
            await s.page.locator('#section-dom-mine [data-jobs-page="1"]').click();
            await s.page.locator('#section-dom-mine [data-job-card="8"] h3').filter({hasText:'Detalhado'}).waitFor();
            assert.equal(await s.page.locator('#section-dom-mine .job-card').count(),2);
            assert.equal(await s.page.locator('#section-dom-mine [data-jobs-page="2"]').isDisabled(),true);
            assert.equal(s.calls.filter(c=>c.path==='/job').at(-1).query.get('offset'),'6');
            assert.equal(await s.page.locator('#section-dom-other .job-card').count(),6);
            await s.page.setViewportSize({width:390,height:844});
            assert.equal(await s.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
            await s.done();
        }
        {
            const s=await session({layout:[widget('bad','jobs',{status_ids:'1,invalid'}),widget('all','jobs',{remove_view_only:false})]});
            await s.page.locator('#section-dom-bad .widget-error').waitFor();
            await s.page.locator('#section-dom-all .jobs-summary').waitFor();
            assert.equal(s.calls.filter(c=>c.path==='/job').length,1);
            assert.equal(s.calls.find(c=>c.path==='/job').query.get('filter[remove_view_only]'),'false'); await s.done();
        }
        {
            const s=await session({layout:[widget('paged','search',{node_id:10,term:'pdf',page_size:3,max_height:240,sort:'newest'})],handle(url){if(url.pathname==='/search')return Array.from({length:8},(_,i)=>asset(i+1,{created_at:`2026-01-0${i+1} 10:00:00+0000`}));}});
            await s.page.locator('.search-result').first().waitFor();
            assert.deepEqual(await s.page.locator('.search-result h3').allTextContents(),['Ativo 8','Ativo 7','Ativo 6']);
            await s.page.locator('[data-search-page="1"]').click();
            assert.deepEqual(await s.page.locator('.search-result h3').allTextContents(),['Ativo 5','Ativo 4','Ativo 3']);
            await s.page.locator('[data-search-page="2"]').click();
            assert.equal(await s.page.locator('.search-result').count(),2);
            assert.equal(await s.page.locator('[data-search-page="3"]').isDisabled(),true);
            assert.equal(s.calls.filter(c=>c.path==='/search').length,1);
            assert.equal(await s.page.locator('.widget-scroll').evaluate(e=>e.clientHeight<=240),true); await s.done();
        }
        {
            const s = await session({ query: '&nodeApiUrl=https%3A%2F%2Fnode.external.test', api: { node: 'https://override.external.test', content: 'https://content.external.test', job: 'https://job.external.test' }, layout: [widget('jobs', 'jobs')] });
            await s.page.locator('#section-dom-jobs .jobs-summary').waitFor();
            assert.equal(s.calls.find(c => c.path.startsWith('/enabler/node/')).host, 'node.external.test');
            assert.equal(s.calls.find(c => c.path.endsWith('/action')).host, 'node.external.test');
            assert.equal(s.calls.find(c => c.path.startsWith('/file/')).host, 'content.external.test');
            assert.equal(s.calls.find(c => c.path === '/job').host, 'job.external.test');
            await s.done();
        }
        {
            const s = await session({ rows: [{widget_id:'header', title:'Home'}], layout: [widget('header', 'header')], api: { node: 'https://node.external.test', content: 'https://content.external.test' }, query: '&contentApiUrl=https%3A%2F%2Foverride.external.test' });
            await s.page.locator('#section-dom-header h1').waitFor();
            assert.equal(s.calls.find(c => c.path.endsWith('/action')).host, 'node.external.test');
            assert.equal(s.calls.find(c => c.path.startsWith('/file/')).host, 'override.external.test');
            await s.done();
        }
        {
            const s = await session({ api: { node: 'https://node.external.test' }, layout: [widget('header', 'header')] });
            await s.page.getByText('Configure api.content', {exact: false}).first().waitFor();
            assert.equal(s.calls.some(c => c.path.startsWith('/file/')), false);
            await s.done();
        }
        {
            const s = await session({ query: '&nodeApiUrl=javascript%3Aalert(1)' });
            await s.page.getByText('Endereço da API node inválido', {exact: false}).first().waitFor();
            assert.equal(s.calls.length, 0);
            await s.done();
        }
        console.log(`${checks} integration scenarios passed; no browser runtime errors.`);
    } finally { await browser.close(); server.close(); }
})().catch(error => { console.error(error); server.close(); process.exitCode = 1; });
