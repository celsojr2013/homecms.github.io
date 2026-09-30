'use strict';

const urlParams = new URLSearchParams(window.location.search);
const token = (urlParams.get('token') || urlParams.get('app-token') || '').replace(/ /g, '+');
const rootFolder = urlParams.get('rootFolder');
const homeAssetID = urlParams.get('homeAssetID');
const serverAddress = urlParams.get('serverAddress') || window.location.origin;
const hideHeaderParam = urlParams.get('hideHeader') === 'true' ||
    (token && (rootFolder || homeAssetID) && urlParams.get('hideHeader') !== 'false');
let activeEnabler = null;
let loadedSettings = {};
let currentLayout = [];
let userAllowedActions = [];
let contentMap = Object.create(null);
const widgetStates = Object.create(null);
const widgetFilters = Object.create(null);
const entryCache = new Map();
let spotlightInterval;
let previewSequence = 0;
let connectionReady = false;
let sheetRows = [];

const html = value => String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
function safeURL(value) {
    if (!value || value === '#') return '';
    try {
        const url = new URL(String(value), serverAddress);
        return ['https:', 'http:'].includes(url.protocol) ? url.href.replace(/'/g, '%27') : '';
    } catch { return ''; }
}
function navigationTarget(service) {
    const config = loadedSettings.navigation || {};
    const applicationId = urlParams.get(`${service}ApplicationId`) || config[`${service}_application_id`];
    if (!/^\d+$/.test(String(applicationId || ''))) return null;
    const address = safeURL(config[`${service}_base_url`] || config.base_url || serverAddress);
    if (!address) return null;
    const base = new URL(address);
    if (!config[`${service}_base_url`] && !config.base_url) {
        base.hostname = base.hostname.replace(/-(?:node|content|job|core)(?=\.)/, '');
    }
    return { baseURL: base.href.replace(/\/$/, ''), applicationId: String(applicationId) };
}
function contentsURL(nodeId, folder = false) {
    const target = navigationTarget('contents');
    if (!target) return '';
    return `${target.baseURL}/content/${encodeURIComponent(target.applicationId)}/${folder ? 'navigation' : 'actions/entry/info'}/${encodeURIComponent(nodeId)}`;
}
function jobDeliverablesURL(jobId) {
    const jobs = navigationTarget('jobs');
    const contents = navigationTarget('contents');
    const business = navigationTarget('business');
    if (!jobs || !contents || !business || !/^\d+$/.test(String(jobId || ''))) return '';
    return `${jobs.baseURL}/job/${encodeURIComponent(jobs.applicationId)}/job/${encodeURIComponent(jobId)}/deliverables/${encodeURIComponent(contents.applicationId)}/business/${encodeURIComponent(business.applicationId)}`;
}
function openContents(nodeId, folder = false) {
    const url = contentsURL(nodeId, folder);
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
    else showToast('Destino do Contents não configurado. Informe o application ID na configuração da página.', 'warning');
}
function apiBaseURL(service) {
    const override = urlParams.get(`${service}ApiUrl`);
    const configured = override || loadedSettings.api?.[service];
    if (configured != null && configured !== '') {
        let base;
        try { base = new URL(configured); } catch { /* Report configuration, not a network failure. */ }
        if (!base || base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
            throw new Error(`Endereço da API ${service} inválido. Use uma URL HTTPS absoluta, sem credenciais, query ou fragmento.`);
        }
        return base.href.replace(/\/$/, '');
    }
    if (loadedSettings.api != null) {
        throw new Error(`Configure api.${service} no Enabler ou ${service}ApiUrl na URL da home.`);
    }
    // Compatibility for homes that do not yet declare explicit API addresses.
    const base = new URL(serverAddress);
    if (base.hostname.endsWith('.vati.rocks')) {
        base.hostname = base.hostname.replace(/-(?:node|content|job|core)(?=\.)/, '');
        base.hostname = base.hostname.replace(/^([^.]+)/, `$1-${service}`);
    }
    return base.href.replace(/\/$/, '');
}
class JamworksAPI {
    static async request(path, options = {}) {
        if (!token) throw new Error('Token de acesso ausente. Abra a página pelo Jamworks.');
        const service = /^\/(node|enabler)(\/|\?)/.test(path) ? 'node' : /^\/job(?:\/|\?|$)/.test(path) ? 'job' : 'content';
        const base = apiBaseURL(service);
        const controller = new AbortController();
        const abort = () => controller.abort();
        if (options.signal?.aborted) controller.abort();
        options.signal?.addEventListener('abort', abort, { once: true });
        const timeout = setTimeout(abort, 30000);
        try {
            const response = await fetch(`${base}/${path.replace(/^\//, '')}`, {
                ...options, signal: controller.signal,
                headers: { 'Content-Type': 'application/json', token, ...options.headers }
            });
            if (!response.ok) {
                const detail = response.status === 401 ? 'Sessão expirada ou token inválido.' :
                    response.status === 403 ? 'Acesso não autorizado.' :
                    response.status === 404 ? 'Recurso não encontrado.' : 'A solicitação falhou.';
                throw new Error(`${detail} HTTP ${response.status} · ${path.split('?')[0]}`);
            }
            if (response.status === 204) return null;
            try { return await response.json(); }
            catch { throw new Error(`Resposta JSON inválida · ${path.split('?')[0]}`); }
        } catch (error) {
            if (error.name === 'AbortError' && !options.signal?.aborted) throw new Error('Tempo limite excedido. Tente novamente.');
            if (error instanceof TypeError) throw new Error('Não foi possível acessar a API. Verifique o servidor, a rede e a configuração de CORS.');
            throw error;
        } finally {
            clearTimeout(timeout);
            options.signal?.removeEventListener('abort', abort);
        }
    }
}
function listFromResponse(value, keys, context) {
    if (Array.isArray(value)) return value;
    for (const key of keys) if (Array.isArray(value?.[key])) return value[key];
    throw new Error(`Formato inesperado na resposta de ${context}.`);
}
function getEntry(id) {
    const key = String(id);
    if (!entryCache.has(key)) {
        const request = JamworksAPI.request(`/entry/${encodeURIComponent(key)}`).then(entry => {
            if (!entry || entry.node_id == null) throw new Error(`Dados do ativo ${key} ausentes na resposta.`);
            return entry;
        }).catch(error => { entryCache.delete(key); throw error; });
        entryCache.set(key, request);
    }
    return entryCache.get(key);
}
async function mapLimit(items, operation, concurrency = 6) {
    let next = 0;
    const results = new Array(items.length);
    await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
        while (next < items.length) {
            const index = next++;
            results[index] = await operation(items[index], index);
        }
    }));
    return results;
}
function thumbnail(entry) {
    const items = Array.isArray(entry?.renditions) ? entry.renditions : [];
    const candidate = items.map(item => typeof item === 'string' ? item : item.url)
        .find(url => /\.(png|jpe?g|webp|gif|avif)(?:\?|$)/i.test(url || ''));
    return safeURL(candidate);
}
function assetType(entry) {
    if (entry.type === 'folder') return 'folder';
    const mime = String(entry.mime || '').toLowerCase();
    if (mime.startsWith('image/')) return 'image';
    if (mime.startsWith('video/')) return 'video';
    if (mime.startsWith('audio/')) return 'audio';
    if (mime.includes('pdf') || String(entry.extension).toLowerCase() === 'pdf') return 'pdf';
    return 'file';
}
function formatBytes(bytes) {
    if (bytes == null || Number(bytes) < 0 || !Number.isFinite(Number(bytes))) return 'Não informado';
    const size = Math.max(0, Number(bytes));
    const exponent = size ? Math.min(4, Math.floor(Math.log(size) / Math.log(1024))) : 0;
    return `${Number((size / 1024 ** exponent).toFixed(1))} ${['Bytes', 'KB', 'MB', 'GB', 'TB'][exponent]}`;
}
function formatDate(value) {
    if (!value) return 'Não informado';
    const normalized = String(value).replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
    const date = new Date(normalized);
    return Number.isNaN(date.getTime()) ? 'Data inválida' : date.toLocaleDateString('pt-BR');
}
function escapeData(value) {
    if (typeof value === 'string') return html(value);
    if (Array.isArray(value)) return value.map(escapeData);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, escapeData(item)]));
    return value;
}
function messageCard(message, error = false) {
    return `<div class="widget-message ${error ? 'widget-error' : ''}" role="${error ? 'alert' : 'status'}">${html(message)}</div>`;
}
function setConnection(label, detail, error = false) {
    document.querySelector('.status-text').textContent = label;
    document.querySelector('.status-indicator .dot').classList.toggle('active', !error && connectionReady);
    document.querySelector('.env-badge').textContent = label;
    document.querySelector('.env-detail').textContent = detail;
}
function showPageMessage(message, error = false) {
    document.getElementById('page-status').innerHTML = messageCard(message, error) +
        (error ? '<button class="btn btn-secondary" data-reload> Tentar novamente </button>' : '');
}
const renderers = {
    header: renderHeaderModule, spotlight: renderSpotlightModule, miniblog: renderMiniblogModule,
    dam: renderDAMModule, folders: renderFoldersModule,
    automations: renderLinksModule, shortcuts: renderLinksModule
};
function renderWidget(config) {
    const section = document.getElementById(`section-dom-${config.id}`);
    if (!section) return;
    const type = config.type || config.id;
    const title = `<div class="section-header"><h2>${html(config.title || config.id)}</h2></div>`;
    const state = widgetStates[config.id];
    if (type === 'jobs' && window.HomeJobs) { window.HomeJobs.render(section, config); return; }
    if (type === 'search' && window.HomeSearch) {
        window.HomeSearch.render(section, config);
        return;
    }
    if (state?.loading) section.innerHTML = title + messageCard('Carregando…');
    else if (state?.error) section.innerHTML = title + messageCard(state.error, true) +
        `<button class="btn btn-secondary" data-retry-widget="${html(config.id)}">Tentar novamente</button>`;
    else if (!renderers[type]) section.innerHTML = title + messageCard(`Tipo de widget não reconhecido: ${type}`, true);
    else if (!contentMap[config.id]?.length) section.innerHTML = title + messageCard('Nenhum conteúdo disponível para este widget.');
    else section.innerHTML = renderers[type](escapeData(config), escapeData(contentMap[config.id]));
    section.querySelectorAll('img').forEach(img => {
        if (!img.getAttribute('src')) { img.removeAttribute('src'); img.hidden = true; }
        img.addEventListener('error', () => {
            img.hidden = true;
            img.parentElement.classList.add('media-unavailable');
            img.parentElement.title = 'Imagem indisponível';
        }, { once: true });
    });
}
function renderDashboard() {
    const container = document.getElementById('dashboard-modules');
    container.replaceChildren();
    [...currentLayout].sort((a, b) => a.order - b.order).filter(config => config.active).forEach(config => {
        const section = document.createElement('section');
        section.className = 'dashboard-section';
        section.id = `section-dom-${config.id}`;
        section.style.setProperty('--span', Math.max(1, Math.min(12, Number(config.cols || config.columns) || 12)));
        container.appendChild(section);
        renderWidget(config);
    });
}
function renderLinksModule(config, data) {
    return `<div class="section-header"><h2>${config.title}</h2></div><div class="automations-grid">${data.map(item => `
        <a class="automation-card" ${item.link ? `href="${item.link}" target="_blank" rel="noopener noreferrer"` : 'aria-disabled="true"'}>
            ${item.image ? `<img class="shortcut-image" src="${item.image}" alt="">` : ''}
            <div class="automation-details"><h4>${item.title}</h4><p>${item.description || ''}</p>
            ${item.link ? '' : '<span>Link não configurado</span>'}</div>
        </a>`).join('')}</div>`;
}
function validateLayout(layout) {
    if (!Array.isArray(layout)) throw new Error('O Enabler precisa conter uma lista de widgets em layout.');
    const ids = new Set();
    return layout.map((config, index) => {
        if (!config || !/^[a-zA-Z0-9_-]+$/.test(config.id || '') || ids.has(config.id)) {
            throw new Error('Cada widget deve ter um id único, formado por letras, números, hífen ou sublinhado.');
        }
        ids.add(config.id);
        return { ...config, type: config.type || config.id, active: config.active !== false, order: Number.isFinite(Number(config.order)) ? Number(config.order) : index };
    });
}
async function loadWidget(config, rows) {
    const id = config.id;
    widgetStates[id] = { loading: true, rows };
    renderWidget(config);
    try {
        const type = config.type || config.id;
        let data;
        if (type === 'search' && window.HomeSearch) {
            window.HomeSearch.configure(config, rows);
            widgetStates[id] = { rows };
            renderWidget(config);
            window.HomeSearch.start(config);
            return;
        }
        if (type === 'jobs') {
            window.HomeJobs.configure(config, rows);
            widgetStates[id] = { rows };
            window.HomeJobs.start(config.id);
            return;
        } else if (type === 'folders') {
            data = await mapLimit(rows, async row => {
                const folderId = row.folder_id || row.node_id;
                if (!folderId) throw new Error('Pasta sem node_id ou folder_id na planilha.');
                const response = await JamworksAPI.request(`/entry/list/${encodeURIComponent(folderId)}`);
                const entries = listFromResponse(response, ['entries'], `pasta ${folderId}`);
                entries.forEach(entry => entryCache.set(String(entry.node_id), Promise.resolve(entry)));
                return { id: folderId, title: row.title || `Pasta ${folderId}`, entries: entries.map(entry => ({
                    ...entry, thumbnail: thumbnail(entry), link: contentsURL(entry.node_id, entry.type === 'folder')
                })) };
            });
        } else if (type === 'dam') {
            if (!homeAssetID && rootFolder && rows.length === 0) {
                const response = await JamworksAPI.request(`/entry/list/${encodeURIComponent(rootFolder)}`);
                const entries = listFromResponse(response, ['entries'], `pasta ${rootFolder}`);
                entries.forEach(entry => entryCache.set(String(entry.node_id), Promise.resolve(entry)));
                rows = entries.map(entry => ({ node_id: entry.node_id }));
            }
            data = await mapLimit(rows, async row => {
                if (!row.node_id) throw new Error('Ativo sem node_id na planilha.');
                const entry = await getEntry(row.node_id);
                const imageEntry = row.image_id ? await getEntry(row.image_id) : entry;
                return {
                    id: entry.node_id, name: row.title || entry.name, type: assetType(entry),
                    thumbnail: thumbnail(imageEntry), hasCustomImage: !!row.image_id,
                    size: formatBytes(entry.filesize), status: row.status || '',
                    link: safeURL(row.link) || contentsURL(entry.node_id, entry.type === 'folder')
                };
            });
        } else {
            data = await mapLimit(rows, async row => {
                const imageEntry = row.image_id || row.node_id ? await getEntry(row.image_id || row.node_id) : null;
                let link = safeURL(row.link);
                if (!link && row.node_id) {
                    const entry = await getEntry(row.node_id);
                    link = contentsURL(entry.node_id, entry.type === 'folder');
                }
                return {
                    title: row.title || '', description: row.description || row.text || '', text: row.text || row.description || '',
                    CTA: row.CTA || 'Acessar', link, image: safeURL(row.image_url) || thumbnail(imageEntry),
                    date: row.date || '', tag: row.tag || ''
                };
            });
        }
        contentMap[id] = data;
        widgetStates[id] = { rows };
    } catch (error) {
        contentMap[id] = [];
        widgetStates[id] = { rows, error: error.message };
    }
    renderWidget(config);
}
async function fetchJamworksData() {
    loadedSettings = {};
    connectionReady = false;
    entryCache.clear();
    contentMap = Object.create(null);
    currentLayout = [];
    activeEnabler = null;
    userAllowedActions = [];
    window.HomeSearch?.reset();
    window.HomeJobs?.reset();
    applyActionsetFiltering();
    renderDashboard();
    showPageMessage('Carregando configuração…');
    setConnection('Conectando', 'Consultando o Jamworks');
    try {
        if (!token || !(homeAssetID || rootFolder)) throw new Error('Informe token e homeAssetID (ou rootFolder) na URL para carregar conteúdo do Jamworks.');
        const context = encodeURIComponent(homeAssetID || rootFolder);
        const enablers = await JamworksAPI.request(`/enabler/node/${context}?filter[type]=home_setup`);
        activeEnabler = listFromResponse(enablers, ['items'], 'Enablers').find(item => item.enabler_type === 'home_setup');
        if (!activeEnabler) throw new Error('Nenhum Enabler home_setup encontrado neste contexto.');
        let settings;
        try { settings = typeof activeEnabler.enabler_params === 'string' ? JSON.parse(activeEnabler.enabler_params) : activeEnabler.enabler_params; }
        catch { throw new Error('JSON inválido no enabler_params. Corrija a configuração no Jamworks.'); }
        loadedSettings = Array.isArray(settings) ? {} : settings || {};
        currentLayout = validateLayout(Array.isArray(settings) ? settings : settings?.layout);
        applyDynamicStyles(loadedSettings);
        document.getElementById('home-custom-style')?.remove();
        if (loadedSettings.css) {
            const style = document.createElement('style'); style.id = 'home-custom-style';
            style.textContent = loadedSettings.css; document.head.appendChild(style);
        }
        currentLayout.forEach(config => { widgetStates[config.id] = { loading: true }; });
        connectionReady = true;
        renderDashboard();
        showPageMessage(currentLayout.length ? '' : 'O layout não contém widgets.');
        if (currentLayout.length) document.getElementById('page-status').replaceChildren();
        if (!navigationTarget('contents')) showPageMessage('Destino do Contents não configurado. Informe navigation.contents_application_id no Enabler para abrir ativos e pastas.', true);
        setConnection('Conectado', 'Conteúdo real do Jamworks');
        // Permissions and data load independently; a permissions error never grants access.
        let permissionsFailed = false;
        const permissionTask = (async () => {
            try {
                const actions = await JamworksAPI.request(`/node/${context}/action`);
                userAllowedActions = listFromResponse(actions, ['allowed_actions', 'items'], 'permissões')
                    .map(action => typeof action === 'string' ? action : action.action_key || action.key).filter(Boolean);
            } catch (error) { permissionsFailed = true; showPageMessage(`Não foi possível verificar as permissões: ${error.message}`, true); }
            applyActionsetFiltering();
        })();
        const widgets = currentLayout.filter(config => config.active);
        const contentWidgets = widgets;
        if (currentLayout.length) {
            try {
                let rows = [];
                if (homeAssetID) {
                    const sheetName = loadedSettings.sheet_name || 'conteudo';
                    const response = await JamworksAPI.request(`/file/${encodeURIComponent(homeAssetID)}/export?sheet_name=${encodeURIComponent(sheetName)}&format=json&skip=0`);
                    rows = listFromResponse(response, [], `aba ${sheetName}`);
                }
                sheetRows = rows;
                await Promise.all(contentWidgets.map(config => {
                    let widgetRows = rows.filter(row => String(row.widget_id) === config.id);
                    if (!homeAssetID && rootFolder && config.type === 'folders') widgetRows = [{ node_id: rootFolder, title: config.title }];
                    return loadWidget(config, widgetRows);
                }));
            } catch (error) {
                contentWidgets.forEach(config => {
                    widgetStates[config.id] = { error: error.message, reload: true };
                    renderWidget(config);
                });
            }
        }
        await permissionTask;
        const failed = Object.values(widgetStates).some(state => state.error);
        if (failed || permissionsFailed) setConnection('Carregamento parcial', 'Há widgets com erro; consulte as mensagens na página.', true);
    } catch (error) {
        setConnection('Não conectado', error.message, true);
        showPageMessage(error.message, true);
    }
}
function applyActionsetFiltering() {
    const allowed = connectionReady && userAllowedActions.includes('configure-layout');
    ['toggle-config-btn', 'floating-settings-btn', 'save-config-btn'].forEach(id => {
        document.getElementById(id).hidden = !allowed;
    });
}
async function saveJamworksConfig() {
    if (!activeEnabler || !userAllowedActions.includes('configure-layout')) {
        showToast('Não foi possível autorizar a edição do layout.', 'warning'); return;
    }
    const button = document.getElementById('save-config-btn');
    button.disabled = true;
    try {
        const settings = { ...loadedSettings, layout: currentLayout };
        await JamworksAPI.request(`/enabler/${encodeURIComponent(activeEnabler.enabler_id)}`, {
            method: 'PUT', body: JSON.stringify({
                title: activeEnabler.title, aspect_key: activeEnabler.aspect_key,
                enabler_type: 'home_setup', enabler_params: JSON.stringify(settings)
            })
        });
        loadedSettings = settings;
        showToast('Layout salvo no Jamworks.');
    } catch (error) { showToast(`Layout não salvo: ${error.message}`, 'warning'); }
    finally { button.disabled = false; }
}
function renderConfigControls() {
    document.getElementById('config-module-list').innerHTML = [...currentLayout].sort((a, b) => a.order - b.order).map((config, index) => `
        <div class="config-control-item"><span>${html(config.title || config.id)} (${html(config.type)})</span>
        <div class="control-actions"><input type="checkbox" aria-label="Ativar ${html(config.title || config.id)}" data-toggle-widget="${config.id}" ${config.active ? 'checked' : ''}>
        <button class="btn-arrow" data-move-widget="${config.id}" data-move="-1" ${index === 0 ? 'disabled' : ''} aria-label="Subir">▲</button>
        <button class="btn-arrow" data-move-widget="${config.id}" data-move="1" ${index === currentLayout.length - 1 ? 'disabled' : ''} aria-label="Descer">▼</button></div></div>`).join('');
    document.getElementById('json-preview').textContent = JSON.stringify({ ...loadedSettings, layout: currentLayout }, null, 2);
}
function updateSpotlight(widgetId, index, relative = false) {
    const wrap = document.getElementById(`section-dom-${widgetId}`)?.querySelector('.spotlight-carousel-wrap');
    if (!wrap) return;
    const total = Number(wrap.dataset.total);
    if (!total) return;
    const next = ((relative ? Number(wrap.dataset.currentIndex) : 0) + index + total) % total;
    wrap.dataset.currentIndex = String(next);
    wrap.querySelectorAll('.spotlight-slide').forEach((slide, i) => slide.classList.toggle('slide-active', i === next));
    wrap.querySelectorAll('.carousel-dot').forEach((dot, i) => dot.classList.toggle('active', i === next));
}
function showToast(message, type = 'success') {
    const toast = document.createElement('div'); toast.className = `toast ${type}`; toast.textContent = message;
    document.getElementById('toast-container').appendChild(toast);
    setTimeout(() => toast.remove(), 6000);
}
async function openMediaPreview(id) {
    const sequence = ++previewSequence;
    const modal = document.getElementById('media-modal');
    const body = document.getElementById('modal-body-content');
    const action = document.getElementById('modal-action-btn');
    document.getElementById('modal-title').textContent = 'Carregando ativo…';
    document.getElementById('modal-type').textContent = '';
    document.getElementById('modal-metadata').replaceChildren();
    body.innerHTML = messageCard('Carregando…'); action.hidden = true; modal.classList.add('open');
    try {
        const entry = await getEntry(id);
        if (sequence !== previewSequence) return;
        document.getElementById('modal-title').textContent = entry.name || `Ativo ${id}`;
        document.getElementById('modal-type').textContent = entry.extension || entry.mime || entry.type;
        document.getElementById('modal-metadata').textContent = `Tamanho: ${formatBytes(entry.filesize)}`;
        action.textContent = 'Abrir no Contents'; action.hidden = false;
        action.onclick = () => openContents(id, entry.type === 'folder');
        const type = assetType(entry);
        if (['video', 'audio', 'image'].includes(type)) {
            const previews = listFromResponse(await JamworksAPI.request(`/rendition/preview/${encodeURIComponent(id)}`), [], 'preview');
            if (sequence !== previewSequence) return;
            const extension = type === 'video' ? /\.(mp4|webm|mov)(?:\?|$)/i : type === 'audio' ? /\.(mp3|wav|ogg|m4a)(?:\?|$)/i : /\.(png|jpe?g|webp|gif|avif)(?:\?|$)/i;
            const source = previews.map(item => safeURL(item.url)).find(url => extension.test(url)) || (type === 'image' ? thumbnail(entry) : '');
            if (!source) { body.innerHTML = messageCard('Preview indisponível. Abra o ativo no Contents.'); return; }
            const media = document.createElement(type === 'image' ? 'img' : type);
            media.src = source; media.controls = true; media.alt = entry.name || '';
            media.addEventListener('error', () => { body.innerHTML = messageCard('Não foi possível carregar o preview.', true); });
            body.replaceChildren(media);
        } else body.innerHTML = messageCard('Abra o ativo no Contents para visualizar este formato.');
    } catch (error) {
        if (sequence === previewSequence) body.innerHTML = messageCard(error.message, true);
    }
}
function closePreview() {
    previewSequence++;
    const modal = document.getElementById('media-modal');
    modal.querySelectorAll('audio,video').forEach(media => media.pause());
    modal.classList.remove('open'); document.getElementById('modal-body-content').replaceChildren();
}
function toggleConfigurator() {
    if (!userAllowedActions.includes('configure-layout')) return;
    renderConfigControls(); document.getElementById('config-sidebar').classList.toggle('open');
}
function initializeConfigurator() {
    if (hideHeaderParam) document.body.classList.add('header-hidden');
    document.getElementById('toggle-config-btn').addEventListener('click', toggleConfigurator);
    document.getElementById('floating-settings-btn').addEventListener('click', toggleConfigurator);
    document.getElementById('close-config-btn').addEventListener('click', () => document.getElementById('config-sidebar').classList.remove('open'));
    document.getElementById('save-config-btn').addEventListener('click', saveJamworksConfig);
    document.getElementById('copy-json-btn').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText(document.getElementById('json-preview').textContent); showToast('Configuração copiada.'); }
        catch { showToast('Não foi possível copiar a configuração.', 'warning'); }
    });
    document.getElementById('modal-close-btn').addEventListener('click', closePreview);
    document.getElementById('media-modal').addEventListener('click', event => { if (event.target.id === 'media-modal') closePreview(); });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') { closePreview(); document.getElementById('config-sidebar').classList.remove('open'); }
        if (event.ctrlKey && event.altKey && event.key.toLowerCase() === 's') { event.preventDefault(); toggleConfigurator(); }
        const target = event.target.closest('[data-open-url],[data-open-folder],[data-preview]');
        if (target && ['Enter', ' '].includes(event.key) && target.getAttribute('role')) { event.preventDefault(); target.click(); }
    });
    document.addEventListener('click', event => {
        const target = event.target.closest('[data-filter],[data-retry-widget],[data-reload],[data-preview],[data-open-folder],[data-open-url],[data-carousel],[data-toggle-widget],[data-move-widget]');
        if (!target) return;
        const d = target.dataset;
        if ('reload' in d) { window.location.reload(); return; }
        if (d.retryWidget) {
            const config = currentLayout.find(item => item.id === d.retryWidget);
            const state = widgetStates[config.id];
            if (state?.reload) window.location.reload();
            else loadWidget(config, state?.rows || []);
        }
        if (d.filter) { widgetFilters[d.widget] = d.filter; renderWidget(currentLayout.find(item => item.id === d.widget)); }
        if (d.preview) openMediaPreview(d.preview);
        if (d.openFolder) openContents(d.openFolder, true);
        if (d.openUrl) { const url = safeURL(d.openUrl); if (url) window.open(url, '_blank', 'noopener,noreferrer'); }
        if (d.carousel) updateSpotlight(d.carousel, Number(d.slide ?? d.direction), d.direction != null);
        if ((d.toggleWidget || d.moveWidget) && userAllowedActions.includes('configure-layout')) {
            const config = currentLayout.find(item => item.id === (d.toggleWidget || d.moveWidget));
            if (d.toggleWidget) {
                config.active = target.checked;
                if (config.active && !widgetStates[config.id]?.rows) {
                    const rows = sheetRows.filter(row => String(row.widget_id) === config.id);
                    if (!homeAssetID && rootFolder && config.type === 'folders') rows.push({ node_id: rootFolder, title: config.title });
                    renderDashboard(); loadWidget(config, rows); renderConfigControls(); return;
                }
            } else {
                const sorted = [...currentLayout].sort((a, b) => a.order - b.order);
                const index = sorted.indexOf(config), next = index + Number(d.move);
                if (next >= 0 && next < sorted.length) [sorted[index], sorted[next]] = [sorted[next], sorted[index]];
                sorted.forEach((item, i) => { item.order = i; });
            }
            renderDashboard(); renderConfigControls();
        }
    });
    spotlightInterval = setInterval(() => {
        document.querySelectorAll('.spotlight-carousel-wrap').forEach(wrap => updateSpotlight(wrap.dataset.widgetId, 1, true));
    }, 6000);
    fetchJamworksData();
}
window.addEventListener('DOMContentLoaded', initializeConfigurator);

function renderHeaderModule(config, data) {
    const item = (data && data.length > 0) ? data[0] : {
        title: "Home",
        description: "Sistema Integrado",
        image: ""
    };
    const imgHtml = item.image ? `<img src="${item.image}" alt="Logo" style="max-height: 80px; object-fit: contain; border-radius: var(--radius-sm);">` : '';

    return `
        <div class="header-module-container" style="display: flex; align-items: center; gap: 1.5rem; padding: 0.5rem;">
            ${imgHtml}
            <div class="header-module-text">
                <h1 style="margin: 0; font-size: 2rem; font-weight: 800; color: var(--color-text-bright);">${item.title}</h1>
                <p style="margin: 0; font-size: 1rem; color: var(--color-text-muted);">${item.description}</p>
            </div>
        </div>
    `;
}

// 1b. Miniblog Grid Section
function renderMiniblogModule(config, data) {
    if (!data || data.length === 0) {
        return `
            <div class="section-header">
                <div class="section-title">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
                        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
                    </svg>
                    <h2>${config.title}</h2>
                </div>
            </div>
            <div class="no-data-card" style="padding: 2.5rem; text-align: center; background: rgba(255,255,255,0.02); border-radius: var(--radius-md); border: 1px solid rgba(255,255,255,0.05)">
                <p style="color: var(--color-text-muted)">Nenhuma publicação disponível na planilha no momento.</p>
            </div>
        `;
    }

    let cardsHTML = "";
    data.forEach((post, i) => {
        cardsHTML += `
            <div class="blog-card">
                <div class="blog-img-wrap">
                    <span class="blog-tag">${post.tag || ''}</span>
                    ${post.image ? `<img class="blog-img" src="${post.image}" alt="${post.title}" loading="lazy">` : `<span class="media-placeholder">Sem imagem</span>`}
                </div>
                <div class="blog-content">
                    <div class="blog-date">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                            <line x1="16" y1="2" x2="16" y2="6"/>
                            <line x1="8" y1="2" x2="8" y2="6"/>
                            <line x1="3" y1="10" x2="21" y2="10"/>
                        </svg>
                        <span>${post.date || ''}</span>
                    </div>
                    <h3 class="blog-title">${post.title}</h3>
                    <p class="blog-text">${post.text}</p>
                    <div class="blog-footer">
                        <a href="${post.link}" target="_blank" rel="noopener noreferrer" class="blog-readmore">
                            <span>Acessar Conteúdo</span>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                                <line x1="5" y1="12" x2="19" y2="12"/>
                                <polyline points="12 5 19 12 12 19"/>
                            </svg>
                        </a>
                    </div>
                </div>
            </div>
        `;
    });

    return `
        <div class="section-header">
            <div class="section-title">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
                    <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
                </svg>
                <h2>${config.title}</h2>
            </div>
            <!-- <span class="badge" style="color:var(--color-secondary); background:rgba(112,0,255,0.1)">Marketing & Brand</span> -->
        </div>
        <div class="blog-grid">
            ${cardsHTML}
        </div>
    `;
}

// 1. Spotlight Hero
function renderSpotlightModule(config, data) {
    if (data && data.length > 0) {
        let slidesHTML = "";
        let dotsHTML = "";

        data.forEach((item, i) => {
            const isActive = i === 0;
            slidesHTML += `
                <div class="spotlight-slide ${isActive ? 'slide-active' : ''}" style="background-image: url('${item.image || ''}')">
                    <div class="banner-content">
                        <div class="banner-info">
                            <span class="tag">Destaque ${i + 1}</span>
                            <h3>${item.title || 'Ativo da Marca'}</h3>
                            <p>${item.description || item.text || 'Acesse rapidamente os criativos, peças e campanhas da marca em destaque.'}</p>
                        </div>
                        <div class="banner-actions">
                            <a class="btn btn-primary" href="${item.link}" target="_blank" rel="noopener noreferrer">
                                <span>${item.CTA || 'Acessar Ativo'}</span>
                                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="margin-left: 5px;">
                                    <line x1="5" y1="12" x2="19" y2="12"/>
                                    <polyline points="12 5 19 12 12 19"/>
                                </svg>
                            </a>
                        </div>
                    </div>
                </div>
            `;
            dotsHTML += `
                <span class="carousel-dot ${isActive ? 'active' : ''}" data-slide="${i}" data-carousel="${config.id}"></span>
            `;
        });

        return `
            <div class="section-header">
                <div class="section-title">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
                    </svg>
                    <h2>${config.title}</h2>
                </div>
            </div>
            <div class="spotlight-carousel-wrap" data-widget-id="${config.id}" data-current-index="0" data-total="${data.length}">
                ${slidesHTML}
                
                <button class="carousel-nav-btn prev" data-direction="-1" data-carousel="${config.id}" aria-label="Destaque anterior">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                        <polyline points="15 18 9 12 15 6"/>
                    </svg>
                </button>
                <button class="carousel-nav-btn next" data-direction="1" data-carousel="${config.id}" aria-label="Próximo destaque">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                        <polyline points="9 18 15 12 9 6"/>
                    </svg>
                </button>
                
                <div class="carousel-dots">
                    ${dotsHTML}
                </div>
            </div>
        `;
    }

    return "";
}

// 2b. Folders Module Section
function renderFoldersModule(config, data) {
    if (!data || data.length === 0) {
        return `
            <div class="section-header">
                <div class="section-title">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                    </svg>
                    <h2>${config.title}</h2>
                </div>
            </div>
            <div class="no-data-card" style="padding: 2.5rem; text-align: center; background: rgba(255,255,255,0.02); border-radius: var(--radius-md); border: 1px solid rgba(255,255,255,0.05)">
                <p style="color: var(--color-text-muted)">Nenhuma pasta configurada no momento.</p>
            </div>
        `;
    }

    let foldersHTML = "";
    data.forEach((folder, idx) => {
        let entriesHTML = "";
        if (folder.entries && folder.entries.length > 0) {
            folder.entries.forEach(entry => {
                const isFolder = entry.type === 'folder';
                const fileIcon = isFolder
                    ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`
                    : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;

                const thumbUrl = entry.renditionUrl || entry.thumbnail || '';

                entriesHTML += `
                    <div class="folder-entry-item" ${isFolder ? `data-open-folder="${entry.node_id}"` : `data-preview="${entry.node_id}"`} role="button" tabindex="0">
                        <div class="entry-icon-thumb">
                            ${isFolder ? fileIcon : `<img src="${thumbUrl}" alt="${entry.name}" onerror="this.style.display='none'; this.nextElementSibling.style.display='block';"><div class="fallback-icon" style="display:none;">${fileIcon}</div>`}
                        </div>
                        <div class="entry-meta">
                            <span class="entry-name" title="${entry.name}">${entry.name}</span>
                            <span class="entry-size">${entry.filesize ? formatBytes(entry.filesize) : (entry.mime || 'Arquivo')}</span>
                        </div>
                    </div>
                `;
            });
        } else {
            entriesHTML = `
                <div class="empty-folder-indicator" style="grid-column: 1 / -1; padding: 1.5rem; text-align: center; color: var(--color-text-muted); font-size: 0.9rem;">
                    Esta pasta está vazia.
                </div>
            `;
        }

        foldersHTML += `
            <div class="folder-container-card glassmorphism" style="margin-bottom: 2rem; padding: 1.5rem; border-radius: var(--radius-lg); background: rgba(255,255,255,0.015); border: 1px solid rgba(255,255,255,0.04);">
                <div class="folder-header" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.2rem; border-bottom: 1px solid rgba(255,255,255,0.06); padding-bottom: 0.8rem;">
                    <div class="folder-title-left" style="display: flex; align-items: center; gap: 0.75rem;">
                        <span style="color: var(--color-primary); display: flex; align-items: center;">
                            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                            </svg>
                        </span>
                        <h3 style="margin: 0; font-size: 1.15rem; font-weight: 600; color: var(--color-text-bright);">${folder.title}</h3>
                    </div>
                    <button class="btn btn-secondary btn-tiny" data-open-folder="${folder.id}">Abrir no Jamworks</button>
                </div>
                <div class="folder-entries-grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 1rem;">
                    ${entriesHTML}
                </div>
            </div>
        `;
    });

    return `
        <div class="section-header">
            <div class="section-title">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                </svg>
                <h2>${config.title}</h2>
            </div>
        </div>
        <div class="folders-module-body">
            ${foldersHTML}
        </div>
    `;
}


function renderDAMModule(config, data) {
    const currentFilter = widgetFilters[config.id] || "all";
    let damCardsHTML = "";
    if (!data) data = [];

    // Filter items based on dynamic media-type filter
    const filteredAssets = data.filter(asset => {
        if (currentFilter === "all") return true;
        return asset.type === currentFilter;
    });

    filteredAssets.forEach(asset => {
        let previewThumbnail = "";

        // Dynamic thumbnails based on asset media types
        if (asset.hasCustomImage || asset.type === "image" || asset.type === "video") {
            previewThumbnail = `
                <img src="${asset.thumbnail || ''}" alt="${asset.name}" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">
                <div class="dam-thumbnail-placeholder fallback-icon" style="display:none; justify-content:center; align-items:center; height:100%; width:100%;">
                    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        ${asset.type === "video" ? '<polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/>' : '<rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>'}
                    </svg>
                </div>
            `;
        } else if (asset.type === "folder") {
            previewThumbnail = `
                <div class="dam-thumbnail-placeholder">
                    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="var(--color-primary)" stroke-width="2">
                        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                    </svg>
                    <span style="font-size:0.75rem; font-weight:700">Acessar Pasta</span>
                </div>
            `;
        } else if (asset.type === "audio") {
            previewThumbnail = `
                <div class="dam-thumbnail-placeholder">
                    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>
                    </svg>
                    <div class="audio-waveform-icon">
                        <span style="height: 12px"></span>
                        <span style="height: 25px"></span>
                        <span style="height: 18px"></span>
                        <span style="height: 30px"></span>
                        <span style="height: 10px"></span>
                        <span style="height: 22px"></span>
                    </div>
                </div>
            `;
        } else if (asset.type === "pdf") {
            previewThumbnail = `
                <div class="dam-thumbnail-placeholder">
                    <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="var(--color-danger)" stroke-width="2">
                        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M16 13H8m8 4H8"/>
                    </svg>
                    <span style="font-size:0.75rem; font-weight:700">PDF</span>
                </div>
            `;
        }

        damCardsHTML += `
            <div class="dam-card" id="dam-card-${asset.id}" data-open-url="${asset.link}" role="link" tabindex="0" style="cursor: pointer;">
                <div class="dam-thumbnail-container">
                    <span class="media-tag-type">${asset.type.toUpperCase()}</span>
                    ${previewThumbnail}
                </div>
                <div class="dam-info-block">
                    <h4>${asset.name}</h4>
                    <div class="dam-meta-row">
                        <span>Tamanho: ${asset.size}</span>
                        <span style="color:var(--color-success)">${asset.status}</span>
                    </div>
                </div>
            </div>
        `;
    });

    return `
        <div class="section-header">
            <div class="section-title">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>
                </svg>
                <h2>${config.title}</h2>
            </div>
            
            <div class="dam-filter-bar">
                <div class="filter-tabs">
                    <button class="filter-tab ${currentFilter === 'all' ? 'active' : ''}" data-widget="${config.id}" data-filter="all">Todos</button>
                    <button class="filter-tab ${currentFilter === 'image' ? 'active' : ''}" data-widget="${config.id}" data-filter="image">Imagens</button>
                    <button class="filter-tab ${currentFilter === 'video' ? 'active' : ''}" data-widget="${config.id}" data-filter="video">Vídeos</button>
                    <button class="filter-tab ${currentFilter === 'audio' ? 'active' : ''}" data-widget="${config.id}" data-filter="audio">Áudios</button>
                    <button class="filter-tab ${currentFilter === 'pdf' ? 'active' : ''}" data-widget="${config.id}" data-filter="pdf">PDFs</button>
                </div>
            </div>
        </div>
        
        <div class="dam-grid">
            ${damCardsHTML}
        </div>
    `;
}

// 4. Creative Automations

function hexToRgbStr(hex) {
    if (!hex) return null;
    let cleanHex = hex.replace('#', '');
    if (cleanHex.length === 3) cleanHex = cleanHex.split('').map(c => c + c).join('');
    const result = /^([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(cleanHex);
    return result ? `${parseInt(result[1], 16)}, ${parseInt(result[2], 16)}, ${parseInt(result[3], 16)}` : null;
}

function applyDynamicStyles(styleConfig) {
    if (!styleConfig) return;
    const root = document.documentElement;
    if (styleConfig.theme) {
        const theme = styleConfig.theme;
        if (theme.primaryColor) {
            root.style.setProperty('--color-primary', theme.primaryColor);
            const rgb = hexToRgbStr(theme.primaryColor);
            if (rgb) root.style.setProperty('--color-primary-rgb', rgb);
        }
        if (theme.secondaryColor) {
            root.style.setProperty('--color-secondary', theme.secondaryColor);
            const rgb = hexToRgbStr(theme.secondaryColor);
            if (rgb) root.style.setProperty('--color-secondary-rgb', rgb);
        }
        if (theme.backgroundColor) {
            root.style.setProperty('--color-bg-darker', theme.backgroundColor);
            root.style.setProperty('--color-bg-dark', theme.backgroundColor);
        }
        if (theme.cardBackground) root.style.setProperty('--color-card-bg', theme.cardBackground);

        // Map text colors if provided for light/dark themes
        if (theme.textColor) {
            root.style.setProperty('--color-text-main', theme.textColor);
            root.style.setProperty('--color-text-bright', theme.textColor);
        }
        if (theme.textMutedColor) {
            root.style.setProperty('--color-text-muted', theme.textMutedColor);
        }
    }
    if (styleConfig.typography) {
        const typography = styleConfig.typography;
        if (typography.fontFamily) root.style.setProperty('--font-family', typography.fontFamily);
        if (typography.fontSizeBase) root.style.setProperty('--font-size-base', typography.fontSizeBase);
        if (typography.fontSizeTitle) root.style.setProperty('--font-size-title', typography.fontSizeTitle);
    }
}

// Jobs are paginated on the server; detail requests share a four-request queue.
window.HomeJobs = (() => {
    const states = new Map(), cache = new Map(), queue = [];
    let running = 0;
    const current = state => states.get(state.config.id) === state;
    const optNumber = (value, fallback, min, max, name) => {
        if (value == null || String(value).trim() === '') return fallback;
        const n = Number(value);
        if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} deve ser um inteiro entre ${min} e ${max}.`);
        return n;
    };
    function drain() {
        while (running < 4 && queue.length) {
            const task = queue.shift(); running++;
            task().finally(() => { running--; drain(); });
        }
    }
    function detail(id) {
        const key = String(id);
        if (!cache.has(key)) {
            const promise = new Promise((resolve, reject) => {
                queue.push(async () => {
                    try {
                        const job = await JamworksAPI.request(`/job/${encodeURIComponent(key)}`);
                        if (!job || String(job.job_id) !== key || !job.fields || typeof job.fields !== 'object') throw new Error('Resposta de detalhes do job inválida.');
                        resolve(job);
                    } catch (error) { reject(error); }
                });
                drain();
            });
            cache.set(key, promise);
            promise.catch(() => { if (cache.get(key) === promise) cache.delete(key); });
            if (cache.size > 200) cache.delete(cache.keys().next().value);
        }
        return cache.get(key);
    }
    function configure(config, rows) {
        states.get(config.id)?.controller?.abort();
        const state = { config, items: [], page: 0, phase: 'idle', sequence: 0 };
        const row = rows[0] || {}, option = key => row[key] != null && String(row[key]).trim() !== '' ? row[key] : config[key];
        try {
            if (rows.length > 1) throw new Error('Use apenas uma linha de configuração por widget de jobs.');
            const statuses = String(option('status_ids') ?? '').trim();
            if (statuses && !/^\d+(\s*,\s*\d+)*$/.test(statuses)) throw new Error('status_ids deve conter IDs separados por vírgulas, por exemplo: 1,2,3.');
            const flag = String(option('remove_view_only') ?? '').trim().toLowerCase() || 'true';
            if (!['true', 'false', '1', '0'].includes(flag)) throw new Error('remove_view_only deve ser TRUE ou FALSE.');
            state.settings = {
                size: optNumber(option('page_size'), 6, 1, 50, 'page_size'),
                height: optNumber(option('max_height'), 480, 240, 1000, 'max_height'),
                statuses: statuses.replace(/\s/g, ''), actionable: ['true','1'].includes(flag)
            };
        } catch (error) { state.phase = 'config-error'; state.error = error.message; }
        states.set(config.id, state);
    }
    function card(item, state) {
        const job = item.job, f = job.fields || {}, id = String(job.job_id);
        const meta = [f.customer_title || job.customer_name, f.campaign_title || job.campaign_name].filter(Boolean);
        const facts = [['Anunciante', f.anunciante_key], ['Agência', f.agencia_key], ['Fluxo', f.lane_title], ['Responsabilidade', f.pool_title], ['Solicitante', f.submitter_name]];
        const deadline = f.deadline || job.deadline;
        const date = /^\d{4}-\d{2}-\d{2}/.test(deadline || '') ? deadline.slice(0,10).split('-').reverse().join('/') : formatDate(deadline);
        const url = jobDeliverablesURL(id);
        return `<article class="job-card job-compact" data-job-card="${html(id)}">
            <div class="job-main"><small>Job #${html(id)}</small><h3>${html(f.job_title || job.job_title || job.name || `Job ${id}`)}</h3>
            ${meta.length ? `<p>${meta.map(html).join(' · ')}</p>` : ''}
            <p class="job-stage">${html(f.status_title || job.status_title || job.status_type || 'Etapa não informada')}</p></div>
            <div class="job-deadline"><span>Prazo</span><strong>${html(deadline ? date : 'Não informado')}</strong></div>
            <div class="job-actions-block">${url ? `<a class="btn btn-secondary btn-tiny" href="${html(url)}" target="_blank" rel="noopener noreferrer">Entregáveis</a>` : ''}</div>
            <div class="job-enrichment">${item.phase === 'loading' ? '<span>Carregando detalhes…</span>' : item.phase === 'error' ? `<span class="job-detail-error">Detalhes indisponíveis: ${html(item.error)}</span> <button class="btn btn-secondary btn-tiny" data-job-detail="${html(id)}" data-jobs-widget="${html(state.config.id)}">Tentar detalhes novamente</button>` : ''}
            ${item.phase === 'ready' && (facts.some(([,v]) => v) || f.instrucoes) ? `<details><summary>Mais informações</summary><dl>${facts.filter(([,v]) => v).map(([k,v]) => `<div><dt>${html(k)}</dt><dd>${html(v)}</dd></div>`).join('')}</dl>${f.instrucoes ? `<p class="job-instructions">${html(f.instrucoes)}</p>` : ''}</details>` : ''}</div>
        </article>`;
    }
    function render(section, config) {
        const state = states.get(config.id), title = `<div class="section-header"><h2>${html(config.title || 'Jobs')}</h2></div>`;
        if (!state) {
            const failure = widgetStates[config.id];
            section.innerHTML = title + messageCard(failure?.error || 'Carregando configuração dos jobs…', !!failure?.error) + (failure?.error ? `<button class="btn btn-secondary" data-retry-widget="${html(config.id)}">Tentar novamente</button>` : ''); return;
        }
        if (['error','config-error'].includes(state.phase)) {
            section.innerHTML = title + messageCard(state.error, true) + (state.phase === 'error' ? `<button class="btn btn-secondary" data-jobs-page="${state.page}" data-jobs-widget="${html(config.id)}">Tentar novamente</button>` : ''); return;
        }
        if (state.phase === 'idle' || state.phase === 'loading') { section.innerHTML = title + messageCard('Carregando jobs…'); return; }
        const settings = state.settings, start = state.page * settings.size;
        const count = state.items.length, total = state.total;
        section.innerHTML = title + `<p class="jobs-summary" aria-live="polite">${count ? `${start+1}–${start+count}${total == null ? '' : ` de ${total}`} jobs` : 'Nenhum conteúdo disponível para este widget: nenhum job nesta página.'}${settings.actionable ? ' · Apenas jobs com ação' : ''}${settings.statuses ? ` · Status: ${html(settings.statuses)}` : ''}</p>
            <div class="jobs-list widget-scroll" style="max-height:${settings.height}px" tabindex="0" role="region" aria-label="Lista de ${html(config.title || 'jobs')}">${state.items.map(item => card(item,state)).join('')}</div>
            <nav class="widget-pagination" aria-label="Paginação de ${html(config.title || 'jobs')}"><button class="btn btn-secondary" data-jobs-page="${state.page-1}" data-jobs-widget="${html(config.id)}" ${state.page === 0 ? 'disabled' : ''}>Anterior</button><span>Página ${state.page+1}</span><button class="btn btn-secondary" data-jobs-page="${state.page+1}" data-jobs-widget="${html(config.id)}" ${!state.hasNext ? 'disabled' : ''}>Próxima</button></nav>`;
    }
    function refresh(state) { if (current(state)) { const section = document.getElementById(`section-dom-${state.config.id}`); if (section) render(section,state.config); } }
    async function enrich(state, item, seq) {
        item.phase = 'loading';
        try {
            const data = await detail(item.job.job_id);
            if (!current(state) || state.sequence !== seq) return;
            item.job = { ...item.job, ...data, fields: { ...item.job.fields, ...data.fields } }; item.phase = 'ready';
        } catch (error) {
            if (!current(state) || state.sequence !== seq) return;
            item.phase = 'error'; item.error = error.message;
        }
        const section = document.getElementById(`section-dom-${state.config.id}`);
        const old = section?.querySelector(`[data-job-card="${item.job.job_id}"]`);
        if (old) old.outerHTML = card(item,state);
    }
    async function start(id, page = 0) {
        const state = states.get(id); if (!state) return;
        if (state.phase === 'config-error') { refresh(state); return; }
        state.controller?.abort(); state.controller = new AbortController();
        const seq = ++state.sequence, settings = state.settings;
        state.page = Math.max(0,page); state.phase = 'loading'; refresh(state);
        const params = new URLSearchParams({order:'job_id', direction:'DESC', limit:String(settings.size), offset:String(state.page*settings.size), 'filter[remove_view_only]':String(settings.actionable)});
        if (settings.statuses) params.set('filter[status_id]',settings.statuses);
        try {
            const response = await JamworksAPI.request(`/job?${params}`, { signal: state.controller.signal });
            if (!current(state) || seq !== state.sequence) return;
            const jobs = listFromResponse(response,['items','jobs'],'jobs');
            if (jobs.some(job => !/^\d+$/.test(String(job?.job_id)))) throw new Error('Lista contém job sem job_id válido.');
            if (jobs.length > settings.size) throw new Error('A API retornou mais jobs que o limite solicitado. Verifique o suporte a limit/offset.');
            state.total = response?.total != null && Number.isFinite(Number(response.total)) && Number(response.total) >= 0 ? Number(response.total) : null;
            state.hasNext = jobs.length > 0 && (state.total == null ? jobs.length === settings.size : (state.page*settings.size+jobs.length < state.total));
            state.items = jobs.map(job=>({job,phase:'loading'})); state.phase = 'ready'; refresh(state);
            state.items.forEach(item=>enrich(state,item,seq));
        } catch (error) {
            if (!current(state) || seq !== state.sequence) return;
            state.phase = 'error'; state.error = error.message; refresh(state);
        }
    }
    document.addEventListener('click', event => {
        const target = event.target.closest('[data-jobs-widget]'); if (!target) return;
        const state = states.get(target.dataset.jobsWidget); if (!state) return;
        if (target.hasAttribute('data-jobs-page')) start(state.config.id, Number(target.dataset.jobsPage));
        else if (target.dataset.jobDetail) {
            const item = state.items.find(item=>String(item.job.job_id) === target.dataset.jobDetail);
            if (item) { target.disabled = true; enrich(state,item,state.sequence); }
        }
    });
    return { configure, render, start, reset() { states.forEach(state=>state.controller?.abort()); states.clear(); cache.clear(); } };
})();
