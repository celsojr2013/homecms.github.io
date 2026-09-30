/* Contextual Contents search. One state and one in-flight request per widget. */
'use strict';
window.HomeSearch = (() => {
    const states = new Map();
    const flag = (value, fallback) => value == null || String(value).trim() === '' ? fallback : ['true', '1'].includes(String(value).trim().toLowerCase());
    function configure(config, rows) {
        const previous = states.get(config.id);
        previous?.controller?.abort();
        const row = rows[0] || {};
        const option = key => row[key] !== undefined && row[key] !== '' ? row[key] : config[key];
        const root = String(option('node_id') || '').trim();
        const term = String(option('term') || '').trim();
        const numberOption = (key, fallback) => option(key) == null || String(option(key)).trim() === '' ? fallback : Number(option(key));
        const settings = {
            pageSize: numberOption('page_size', 12), maxHeight: numberOption('max_height', 480),
            root, term, showInput: flag(option('show_input'), true),
            autoSearch: flag(option('auto_search'), !!term),
            placeholder: String(option('placeholder') || 'Buscar arquivos nesta área'),
            sort: ['newest', 'oldest'].includes(option('sort')) ? option('sort') : 'relevance',
            dateField: option('date_field') === 'updated_at' ? 'updated_at' : 'created_at'
        };
        const error = !Number.isInteger(settings.pageSize) || settings.pageSize < 1 || settings.pageSize > 50 ? 'page_size deve ser um inteiro entre 1 e 50.' :
            !Number.isInteger(settings.maxHeight) || settings.maxHeight < 240 || settings.maxHeight > 1000 ? 'max_height deve ser um inteiro entre 240 e 1000.' :
            rows.length > 1 ? 'Use apenas uma linha de configuração por widget de busca.' :
            !/^\d+$/.test(root) ? 'Configure o node_id da pasta raiz para habilitar esta busca.' :
            !settings.showInput && !term ? 'Uma busca sem campo de entrada precisa de um termo predefinido.' : '';
        states.set(config.id, { settings, query: term, page: 0, items: [], phase: error ? 'config-error' : 'idle', error, sequence: 0, config });
    }
    function parseResults(response) {
        const rows = listFromResponse(response, ['entries', 'items', 'results', 'nodes'], 'busca do Contents');
        return rows.map(entry => {
            if (!entry || entry.node_id == null) throw new Error('Resultado de busca sem node_id. Verifique o formato retornado pela API.');
            return {
                id: String(entry.node_id), name: entry.name || entry.title || `Ativo ${entry.node_id}`,
                type: assetType(entry), mime: entry.mime || '', image: thumbnail(entry),
                created_at: entry.created_at || entry.created_date || null,
                updated_at: entry.updated_at || entry.updated_date || null,
                filesize: entry.filesize,
                url: contentsURL(entry.node_id, entry.type === 'folder')
            };
        });
    }
    function dateValue(item, field) {
        if (!item[field]) return null;
        const value = Date.parse(String(item[field]).replace(' ', 'T').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
        return Number.isNaN(value) ? null : value;
    }
    function orderedItems(state) {
        const items = [...state.items];
        if (state.settings.sort === 'relevance') return items;
        return items.sort((a, b) => {
            const left = dateValue(a, state.settings.dateField), right = dateValue(b, state.settings.dateField);
            if (left == null && right == null) return 0;
            if (left == null) return 1;
            if (right == null) return -1;
            return state.settings.sort === 'newest' ? right - left : left - right;
        });
    }
    function render(section, config) {
        const state = states.get(config.id);
        if (!state) {
            section.innerHTML = `<div class="section-header"><h2>${html(config.title || 'Busca')}</h2></div>` + messageCard(widgetStates[config.id]?.error || 'Carregando configuração da busca…', !!widgetStates[config.id]?.error);
            if (widgetStates[config.id]?.error) section.innerHTML += `<button class="btn btn-secondary" data-retry-widget="${html(config.id)}">Tentar novamente</button>`;
            return;
        }
        const settings = state.settings;
        const form = settings.showInput ? `<form class="search-form" data-search-form="${html(config.id)}">
            <label class="search-label" for="search-input-${html(config.id)}">Termo de busca</label>
            <div class="search-input-row"><input type="search" id="search-input-${html(config.id)}" name="term" value="${html(state.query)}" placeholder="${html(settings.placeholder)}" maxlength="500" required ${state.phase === 'config-error' ? 'disabled' : ''}>
            <button class="btn btn-primary" type="submit" ${state.phase === 'config-error' ? 'disabled' : ''}>Buscar</button></div></form>` :
            `<p class="search-context">Consulta: <strong>${html(settings.term)}</strong></p>`;
        let result;
        if (state.phase === 'loading') result = messageCard('Buscando arquivos…') + `<button class="btn btn-secondary" data-search-cancel="${html(config.id)}">Cancelar</button>`;
        else if (state.phase === 'error' || state.phase === 'config-error') result = messageCard(state.error, true) + (state.phase === 'error' ? `<button class="btn btn-secondary" data-search-retry="${html(config.id)}">Tentar novamente</button>` : '');
        else if (state.phase === 'idle') result = messageCard('Digite um termo para pesquisar nesta área.');
        else if (state.phase === 'cancelled') result = messageCard('Busca cancelada.');
        else if (!state.items.length) result = messageCard(`Nenhum resultado para “${state.submittedQuery}” nesta área.`);
        else result = `<p class="search-summary">${state.items.length} resultado(s) recebido(s) para “${html(state.submittedQuery)}”.</p>
            ${settings.sort !== 'relevance' ? '<p class="search-context">Ordenação por data aplicada aos resultados recebidos da API. Datas não informadas aparecem ao final.</p>' : ''}
            <div class="widget-scroll" style="max-height:${settings.maxHeight}px" tabindex="0" role="region" aria-label="Resultados de ${html(config.title || 'busca')}"><div class="search-results">${orderedItems(state).slice(state.page * settings.pageSize, (state.page + 1) * settings.pageSize).map(item => `<a class="search-result" ${item.url ? `href="${html(item.url)}" target="_blank" rel="noopener noreferrer"` : 'aria-disabled="true"'}>
                <div class="search-result-image">${item.image ? `<img loading="lazy" src="${html(item.image)}" alt="">` : `<span>${html(item.type === 'folder' ? 'PASTA' : item.mime || item.type.toUpperCase())}</span>`}</div>
                <div class="search-result-info"><h3>${html(item.name)}</h3><p>${html(item.mime || item.type)}</p>
                <p>${settings.dateField === 'updated_at' ? 'Atualizado' : 'Criado'}: ${html(formatDate(item[settings.dateField]))}</p>
                ${item.filesize != null ? `<p>${html(formatBytes(item.filesize))}</p>` : ''}</div></a>`).join('')}</div></div><nav class="widget-pagination" aria-label="Paginação de ${html(config.title || 'busca')}"><button class="btn btn-secondary" data-search-page="${state.page-1}" data-search-widget="${html(config.id)}" ${state.page === 0 ? 'disabled' : ''}>Anterior</button><span>${state.page * settings.pageSize + 1}–${Math.min((state.page+1)*settings.pageSize,state.items.length)} de ${state.items.length}</span><button class="btn btn-secondary" data-search-page="${state.page+1}" data-search-widget="${html(config.id)}" ${(state.page+1)*settings.pageSize >= state.items.length ? 'disabled' : ''}>Próxima</button></nav>`;
        section.innerHTML = `<div class="section-header"><h2>${html(config.title || 'Busca')}</h2></div>${form}<div class="search-output" aria-live="polite" aria-busy="${state.phase === 'loading'}">${result}</div>`;
        section.querySelectorAll('.search-result-image img').forEach(img => img.addEventListener('error', () => {
            img.parentElement.textContent = 'Imagem indisponível';
        }, { once: true }));
    }
    function refresh(state) {
        const section = document.getElementById(`section-dom-${state.config.id}`);
        if (section) render(section, state.config);
    }
    async function run(id, term) {
        const state = states.get(id);
        if (!state || state.phase === 'config-error') return;
        const query = String(term ?? state.settings.term).trim();
        if (!query) return;
        state.controller?.abort();
        const sequence = ++state.sequence;
        const controller = new AbortController(); state.controller = controller;
        state.page = 0; state.query = query; state.submittedQuery = query; state.items = []; state.phase = 'loading'; state.error = '';
        refresh(state);
        try {
            const params = new URLSearchParams({ term: query, 'filters[base_node_id]': state.settings.root });
            const response = await JamworksAPI.request(`/search?${params}`, { signal: controller.signal });
            if (state.sequence !== sequence || states.get(id) !== state) return;
            state.items = parseResults(response); state.phase = 'ready';
        } catch (error) {
            if (state.sequence !== sequence || states.get(id) !== state) return;
            state.phase = error.name === 'AbortError' ? 'cancelled' : 'error'; state.error = error.message;
        }
        if (state.sequence === sequence && states.get(id) === state) refresh(state);
    }
    function cancel(id) {
        const state = states.get(id); if (!state) return;
        state.sequence++; state.controller?.abort(); state.phase = 'cancelled'; state.items = []; refresh(state);
    }
    document.addEventListener('submit', event => {
        const form = event.target.closest('[data-search-form]'); if (!form) return;
        event.preventDefault(); run(form.dataset.searchForm, new FormData(form).get('term'));
    });
    document.addEventListener('input', event => {
        const form = event.target.closest('[data-search-form]'); if (!form) return;
        const state = states.get(form.dataset.searchForm); if (state) state.query = event.target.value;
    });
    document.addEventListener('click', event => {
        const paging = event.target.closest('[data-search-page]');
        if (paging) {
            const state = states.get(paging.dataset.searchWidget), page = Number(paging.dataset.searchPage);
            if (state?.phase === 'ready' && Number.isInteger(page) && page >= 0 && page * state.settings.pageSize < state.items.length) {
                state.page = page; refresh(state);
                document.getElementById(`section-dom-${state.config.id}`)?.querySelector(`[data-search-page][data-search-widget="${state.config.id}"]:not([disabled])`)?.focus({ preventScroll: true });
            }
            return;
        }
        const target = event.target.closest('[data-search-retry],[data-search-cancel]'); if (!target) return;
        if (target.dataset.searchRetry) run(target.dataset.searchRetry, states.get(target.dataset.searchRetry)?.submittedQuery);
        if (target.dataset.searchCancel) cancel(target.dataset.searchCancel);
    });
    return {
        configure, render, run,
        start(config) { const state = states.get(config.id); if (state?.settings.autoSearch && state.phase === 'idle') run(config.id, state.settings.term); },
        reset() { states.forEach(state => state.controller?.abort()); states.clear(); }
    };
})();
