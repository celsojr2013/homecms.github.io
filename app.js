/* ==========================================================================
   JAMWORKS PLATFORM CLIENT & ENVIRONMENT CONTEXT
   ========================================================================== */

// URL parameters parsing for Jamworks Platform embedding
const urlParams = new URLSearchParams(window.location.search);
let token = urlParams.get('token') || urlParams.get('app-token');
if (token && token.includes(' ')) {
    token = token.replace(/ /g, '+');
}
const rootFolder = urlParams.get('rootFolder');
const homeAssetID = urlParams.get('homeAssetID');
const serverAddress = urlParams.get('serverAddress') || 'http://localhost:8080';
const coreAddress = urlParams.get('coreAddress') || 'https://jamworks20-core.vati.rocks';
const hideHeaderParam = urlParams.get('hideHeader') === 'true' || (token && (rootFolder || homeAssetID) && urlParams.get('hideHeader') !== 'false');

let isSimulatedMode = !(token && (rootFolder || homeAssetID));
let currentFolderFilter = 'all';

function isHiddenFile(name) {
    if (!name || typeof name !== 'string') return false;
    return name.trim().startsWith('.');
}
let activeEnabler = null; // Stores active Jamworks aspect Enabler layout/theme config
let userAllowedActions = ['create-jobs', 'execute-automations', 'configure-layout']; // Permissions
let currentSpotlightIndex = 0;
let spotlightInterval = null;

class JamworksAPI {
    static async request(path, options = {}) {
        let base = serverAddress.replace(/\/+$/, '');
        // Dynamically route endpoints to correct subdomains if using vati.rocks production address
        if (base.includes('vati.rocks')) {
            base = base.replace('-content', '').replace('-node', '').replace('-job', ''); // clear any existing subdomain marker
            if (path.startsWith('/enabler') || path.startsWith('/node')) {
                base = base.replace('jamworks20.vati.rocks', 'jamworks20-node.vati.rocks');
            } else if (path.startsWith('/job')) {
                base = base.replace('jamworks20.vati.rocks', 'jamworks20-job.vati.rocks');
            } else {
                base = base.replace('jamworks20.vati.rocks', 'jamworks20-content.vati.rocks');
            }
        }
        const url = `${base}/${path.replace(/^\/+/, '')}`;
        const headers = {
            'Content-Type': 'application/json',
            ...(token ? { 'token': token } : {}),
            ...(options.headers || {})
        };
        try {
            const res = await fetch(url, { ...options, headers });
            if (res.status === 204) return null;
            if (!res.ok) throw new Error(`HTTP Error ${res.status}: ${res.statusText}`);
            return await res.json();
        } catch (e) {
            console.error(`Jamworks API Error [${path}]:`, e);
            throw e;
        }
    }
}

/* ==========================================================================
   MOCK DATABASE (DAM & Active Production Jobs)
   ========================================================================== */

// Simulated DAM assets database (with fallback local lists)
let damAssets = [
    {
        id: "dam-1",
        name: "Video_Campanha_DiaDosNamorados_Main.mp4",
        type: "video",
        thumbnail: "https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=500&fit=crop&q=80",
        size: "42.8 MB",
        resolution: "1920x1080",
        aspectRatio: "16:9",
        duration: "30s",
        creator: "Lucas Rocha",
        status: "Aprovado",
        tags: ["Campanha", "Vídeo", "Redes Sociais"]
    },
    {
        id: "dam-2",
        name: "Banner_Promocional_Outfit_Vertical.png",
        type: "image",
        thumbnail: "https://images.unsplash.com/photo-1483985988355-763728e1935b?w=500&fit=crop&q=80",
        size: "8.4 MB",
        resolution: "1080x1920",
        aspectRatio: "9:16",
        creator: "Aline Souza",
        status: "Aprovado",
        tags: ["Outfit", "Mobile", "Banner"]
    },
    {
        id: "dam-3",
        name: "Spot_Radio_Lancamento_Inverno_2026.wav",
        type: "audio",
        thumbnail: "",
        size: "18.2 MB",
        duration: "45s",
        creator: "Marcio Alves",
        status: "Em Produção",
        tags: ["Áudio", "Rádio", "Inverno"]
    },
    {
        id: "dam-4",
        name: "Manual_Identidade_Visual_PagueMenos_V2.pdf",
        type: "pdf",
        thumbnail: "",
        size: "14.5 MB",
        pages: 28,
        creator: "Catarina Dias",
        status: "Aprovado",
        tags: ["Brandbook", "PDF", "Branding"]
    },
    {
        id: "dam-5",
        name: "Hero_Estilo_Urbano_Outono.jpg",
        type: "image",
        thumbnail: "https://images.unsplash.com/photo-1509631179647-0177331693ae?w=500&fit=crop&q=80",
        size: "6.2 MB",
        resolution: "3840x2160",
        aspectRatio: "16:9",
        creator: "Aline Souza",
        status: "Aprovado",
        tags: ["Outono", "Coleção", "Desktop"]
    },
    {
        id: "dam-6",
        name: "Stories_Colecao_Casual_Black.mp4",
        type: "video",
        thumbnail: "https://images.unsplash.com/photo-1490481651871-ab68de25d43d?w=500&fit=crop&q=80",
        size: "15.4 MB",
        resolution: "1080x1920",
        aspectRatio: "9:16",
        duration: "15s",
        creator: "Lucas Rocha",
        status: "Pendente",
        tags: ["Casual", "Stories", "Campanha"]
    }
];

// Simulated active production jobs list
let activeJobs = [
    {
        id: "job-1",
        title: "Campanha Dia dos Namorados - Stories Redimensionamento",
        type: "Vídeo",
        campaign: "Dia dos Namorados 2026",
        customer: "Outfit Store",
        statusTitle: "Criação de Vídeo",
        priority: "Alta",
        currentStep: "Creation", // Briefing, Creation, Review, Approved
        progress: 68,
        assignee: {
            name: "Lucas Rocha",
            avatar: "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=80&fit=crop&q=80"
        },
        deadline: "05/Jun/2026",
        jobFolderId: "mock-folder-1"
    },
    {
        id: "job-2",
        title: "Banner Principal E-commerce - Coleção Outono",
        type: "Imagem",
        campaign: "Outono 2026",
        customer: "Branding SA",
        statusTitle: "Aguardando Revisão",
        priority: "Média",
        currentStep: "Review",
        progress: 90,
        assignee: {
            name: "Aline Souza",
            avatar: "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=80&fit=crop&q=80"
        },
        deadline: "03/Jun/2026",
        jobFolderId: "mock-folder-2"
    },
    {
        id: "job-3",
        title: "Produção de Spot Rádio Inverno - Edição Final",
        type: "Áudio",
        campaign: "Lançamento Inverno",
        customer: "Vati Studio",
        statusTitle: "Aprovado",
        priority: "Alta",
        currentStep: "Creation",
        progress: 35,
        assignee: {
            name: "Marcio Alves",
            avatar: "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=80&fit=crop&q=80"
        },
        deadline: "08/Jun/2026",
        jobFolderId: "mock-folder-nested-1"
    }
];

// Simulated spotlight database representing the template excel values
let spotlightAssets = [
    {
        id: "spotlight-1",
        title: "Campanha de Namorados",
        CTA: "Veja os Ativos",
        link: "https://jamworks20.vati.rocks/content/1/navigation/2423756",
        image: "https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=1200&fit=crop&q=80"
    },
    {
        id: "spotlight-2",
        title: "Campanha dia dos Pais",
        CTA: "Baixe os Templates",
        image: "https://images.unsplash.com/photo-1493612276216-ee3925520721?w=1200&fit=crop&q=80"
    }
];

// Simulated header database representing the template excel values
let headerAssets = [
    {
        title: "SIMVW",
        description: "Sistema Integrado de Marketing Volkswagen",
        image: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=150&fit=crop&q=80"
    }
];

// Simulated automations database representing the template excel values
let automationAssets = [
    {
        id: "auto-story",
        title: "Storyboard Creator",
        description: "Mande seu briefing e Gere suas Histórias e Anime seu Timeline com IA",
        link: "https://jamworks20.vati.rocks/content/1/navigation/2423756"
    },
    {
        id: "auto-redactor",
        title: "Redactor",
        description: "Gere Textos com o aprendizado automático de suas campanhas",
        link: "https://jamworks20.vati.rocks/content/1/navigation/2423756"
    }
];

// Simulated miniblog database representing the template excel values
let miniblogAssets = [
    {
        title: "Post Teste",
        text: "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Donec varius, elit et suscipit ullamcorper, augue mauris tincidunt leo, eget egestas massa felis sed sapien. Sed sollicitudin est lorem, et aliquam sem ullamcorper sit amet. Mauris rutrum risus id enim posuere commodo. Cras purus leo, viverra non velit a, lacinia luctus neque.",
        image: "https://images.unsplash.com/photo-1542435503-956c469947f6?w=800&fit=crop&q=80",
        link: "https://jamworks20.vati.rocks/content/1/navigation/2423756",
        date: "02/Jun/2026",
        tag: "Marketing"
    },
    {
        title: "Post Teste 2",
        text: "Lorem ipsum dolor sit amet, consectetur adipiscing elit. Donec varius, elit et suscipit ullamcorper, augue mauris tincidunt leo, eget egestas massa felis sed sapien. Sed sollicitudin est lorem, et aliquam sem ullamcorper sit amet. Mauris rutrum risus id enim posuere commodo. Cras purus leo, viverra non velit a, lacinia luctus neque.",
        image: "https://images.unsplash.com/photo-1493612276216-ee3925520721?w=800&fit=crop&q=80",
        link: "https://jamworks20.vati.rocks/content/1/navigation/2423756",
        date: "02/Jun/2026",
        tag: "Campanhas"
    }
];

// Predefined configuration layouts representing simulated DAM-linked Client Group Home setups
const layoutPresets = {
    "Cliente Premium": [
        { id: "spotlight", type: "spotlight", active: true, order: 0, title: "Destaque da Marca", columns: 12 },
        { id: "search", type: "search", active: true, order: 1, title: "Busca de Ativos (Sora)", text: "Sora", columns: 12 },
        { id: "miniblog", type: "miniblog", active: true, order: 2, title: "Miniblog & Novidades", columns: 12 },
        { id: "dam", type: "dam", active: true, order: 3, title: "Biblioteca de Ativos (DAM)", columns: 12 },
        { id: "jobs", type: "jobs", active: true, order: 4, title: "Jobs em Andamento", columns: 12 },
        { id: "automations", type: "automations", active: true, order: 5, title: "Automações Criativas", columns: 12 },
        { id: "folders", type: "folders", active: true, order: 6, title: "Listagem de Pastas", columns: 12 }
    ],
    "Agência de Performance": [
        { id: "miniblog", type: "miniblog", active: true, order: 0, title: "Novidades do Miniblog", columns: 12 },
        { id: "jobs", type: "jobs", active: true, order: 1, title: "Painel de Entregas & Jobs", columns: 12 },
        { id: "automations", type: "automations", active: true, order: 2, title: "Ações & Automações Rápidas", columns: 12 },
        { id: "spotlight", type: "spotlight", active: true, order: 3, title: "Criativos em Destaque", columns: 12 },
        { id: "dam", type: "dam", active: true, order: 4, title: "Acesso Rápido DAM", columns: 12 },
        { id: "folders", type: "folders", active: true, order: 5, title: "Listagem de Pastas", columns: 12 }
    ],
    "Diretoria / Aprovações": [
        { id: "spotlight", type: "spotlight", active: true, order: 0, title: "Últimas Campanhas Aprovadas", columns: 12 },
        { id: "jobs", type: "jobs", active: true, order: 1, title: "Aprovações Pendentes", columns: 12 },
        { id: "miniblog", type: "miniblog", active: false, order: 2, title: "Dicas de Branding", columns: 12 },
        { id: "dam", type: "dam", active: true, order: 3, title: "Repositório de Ativos Validados", columns: 12 },
        { id: "automations", type: "automations", active: false, order: 4, title: "Automações Rápidas", columns: 12 },
        { id: "folders", type: "folders", active: true, order: 5, title: "Listagem de Pastas", columns: 12 }
    ]
};

// Global application state
let currentLayout = [...layoutPresets["Cliente Premium"]];
let currentFilter = "all";
let foldersModuleData = [
    {
        id: "mock-folder-1",
        title: "Campanha Dia dos Namorados",
        entries: [
            {
                node_id: "mock-entry-1",
                name: "Video_Campanha_DiaDosNamorados_Main.mp4",
                type: "file",
                mime: "video/mp4",
                thumbnail: "https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=500&fit=crop&q=80",
                filesize: 44879000
            },
            {
                node_id: "mock-entry-2",
                name: "Banner_Promocional_Outfit_Vertical.png",
                type: "file",
                mime: "image/png",
                thumbnail: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=500&fit=crop&q=80",
                filesize: 1258291
            },
            {
                node_id: "mock-folder-nested-1",
                name: "Artes Finais",
                type: "folder",
                entries: []
            }
        ]
    },
    {
        id: "mock-folder-2",
        title: "Redes Sociais & Stories",
        entries: [
            {
                node_id: "mock-entry-3",
                name: "Stories_Influenciadores_Promo.mp4",
                type: "file",
                mime: "video/mp4",
                thumbnail: "https://images.unsplash.com/photo-1492691527719-9d1e07e534b4?w=500&fit=crop&q=80",
                filesize: 15728640
            },
            {
                node_id: "mock-entry-4",
                name: "Post_Carrossel_Instagram_01.jpg",
                type: "file",
                mime: "image/jpeg",
                thumbnail: "https://images.unsplash.com/photo-1542435503-956c469947f6?w=500&fit=crop&q=80",
                filesize: 838860
            }
        ]
    }
];
let folderHistory = [];

let currentSearchFilterMap = {};

let searchModuleData = [
    {
        id: "sora-search",
        title: "Pesquisa: Lançamento Sora Chan",
        term: "Sora",
        entries: [
            {
                node_id: 2452827,
                name: "Novo no Brasil.png",
                type: "file",
                mime: "image/png",
                extension: "png",
                filesize: 2142681,
                created_at: "2026-06-25 19:45:12+0000",
                renditions: ["https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=500&fit=crop&q=80"]
            },
            {
                node_id: 2452828,
                name: "Video_Lancamento_Sora_Chan.mp4",
                type: "file",
                mime: "video/mp4",
                extension: "mp4",
                filesize: 45000000,
                created_at: "2026-06-24 14:20:00+0000",
                renditions: ["https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=500&fit=crop&q=80"]
            },
            {
                node_id: 2452831,
                name: "KeyVisual_Campanha_Sora_Motors.jpg",
                type: "file",
                mime: "image/jpeg",
                extension: "jpg",
                filesize: 3500000,
                created_at: "2026-06-18 16:45:00+0000",
                renditions: ["https://images.unsplash.com/photo-1490481651871-ab68de25d43d?w=500&fit=crop&q=80"]
            }
        ]
    },
    {
        id: "docs-search",
        title: "Pesquisa: Documentos & Manuais",
        term: "Manual",
        entries: [
            {
                node_id: 2452829,
                name: "Catalog_Outono_Sora_2026.pdf",
                type: "file",
                mime: "application/pdf",
                extension: "pdf",
                filesize: 12400000,
                created_at: "2026-06-22 10:15:30+0000",
                renditions: []
            },
            {
                node_id: 2452830,
                name: "Spot_Radio_Sora_Motors.wav",
                type: "file",
                mime: "audio/wav",
                extension: "wav",
                filesize: 8900000,
                created_at: "2026-06-20 11:00:00+0000",
                renditions: []
            }
        ]
    }
];

// Content Map to hold dynamic data per widget
let contentMap = {
    "header": typeof headerAssets !== 'undefined' ? headerAssets : [],
    "spotlight": typeof spotlightAssets !== 'undefined' ? spotlightAssets : [],
    "search": typeof searchModuleData !== 'undefined' ? searchModuleData : [],
    "miniblog": typeof miniblogAssets !== 'undefined' ? miniblogAssets : [],
    "dam": typeof damAssets !== 'undefined' ? damAssets : [],
    "automations": typeof automationAssets !== 'undefined' ? automationAssets : [],
    "folders": typeof foldersModuleData !== 'undefined' ? foldersModuleData : [],
    "jobs": typeof activeJobs !== 'undefined' ? activeJobs : []
};

/* ==========================================================================
   DYNAMIC DASHBOARD RENDERING ENGINE
   ========================================================================== */

function renderDashboard() {
    const container = document.getElementById("dashboard-modules");
    container.innerHTML = "";

    // Sort layouts based on "order" parameter from the meta JSON
    const sortedLayout = [...currentLayout].sort((a, b) => a.order - b.order);

    sortedLayout.forEach(moduleConfig => {
        if (!moduleConfig.active) return;

        let moduleHTML = "";
        const moduleData = contentMap[moduleConfig.id] || [];

        switch (moduleConfig.type || moduleConfig.id) {
            case "header":
                moduleHTML = renderHeaderModule(moduleConfig, moduleData);
                break;
            case "spotlight":
                moduleHTML = renderSpotlightModule(moduleConfig, moduleData);
                break;
            case "miniblog":
                moduleHTML = renderMiniblogModule(moduleConfig, moduleData);
                break;
            case "jobs":
                moduleHTML = renderJobsModule(moduleConfig, moduleData);
                break;
            case "dam":
                moduleHTML = renderDAMModule(moduleConfig, moduleData);
                break;
            case "automations":
                moduleHTML = renderAutomationsModule(moduleConfig, moduleData);
                break;
            case "folders":
                moduleHTML = renderFoldersModule(moduleConfig, moduleData);
                break;
            case "search":
                moduleHTML = renderSearchModule(moduleConfig, moduleData);
                break;
        }

        if (moduleHTML) {
            const sectionWrapper = document.createElement("section");
            sectionWrapper.className = `dashboard-section section-${moduleConfig.id}`;
            sectionWrapper.id = `section-dom-${moduleConfig.id}`;

            // Apply grid columns (respecting max 12) via CSS variable to allow responsive overrides
            const cols = moduleConfig.cols || moduleConfig.columns || 12;
            sectionWrapper.style.setProperty('--span', Math.min(cols, 12));

            sectionWrapper.innerHTML = moduleHTML;
            container.appendChild(sectionWrapper);
        }
    });

    // Wire up events for dynamically rendered UI
    attachDynamicEventListeners();

    // Start auto-play slide animations for Spotlight
    startSpotlightAutoSlide();

    // Smooth progress bar animations
    setTimeout(animateProgressBars, 100);
}

/* ==========================================================================
   MODULE TEMPLATE GENERATORS
   ========================================================================== */

// 1a. Header Section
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
                    <span class="blog-tag">${post.tag || 'Campanhas'}</span>
                    <img class="blog-img" src="${post.image}" alt="${post.title}" loading="lazy">
                </div>
                <div class="blog-content">
                    <div class="blog-date">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                            <line x1="16" y1="2" x2="16" y2="6"/>
                            <line x1="8" y1="2" x2="8" y2="6"/>
                            <line x1="3" y1="10" x2="21" y2="10"/>
                        </svg>
                        <span>${post.date || '02/Jun/2026'}</span>
                    </div>
                    <h3 class="blog-title">${post.title}</h3>
                    <p class="blog-text">${post.text}</p>
                    <div class="blog-footer">
                        <a href="${post.link}" target="_blank" class="blog-readmore">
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
            const tagText = item.tag || item.tag_text || item.category || item.label || `Destaque ${i + 1}`;
            const titleText = item.title || item.name || item.titulo || 'Ativo da Marca';
            const descText = item.description || item.desc || item.descricao || item.text || item.subtitulo || item.subtitle || '';
            const ctaText = item.CTA || item.cta || item.cta_text || item.btn_text || 'Acessar Ativo';
            const linkUrl = item.link || item.url || '#';

            slidesHTML += `
                <div class="spotlight-slide ${isActive ? 'slide-active' : ''}" style="background-image: url('${item.image || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&fit=crop&q=80'}')">
                    <div class="banner-content">
                        <div class="banner-info">
                            <span class="tag">${tagText}</span>
                            <h3>${titleText}</h3>
                            ${descText ? `<p>${descText}</p>` : ''}
                        </div>
                        <div class="banner-actions">
                            <a class="btn btn-primary spotlight-cta-btn" href="${linkUrl}" target="_blank">
                                <span>${ctaText}</span>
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
                <span class="carousel-dot ${isActive ? 'active' : ''}" onclick="setSpotlightSlide('${config.id}', ${i})"></span>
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
                
                <button class="carousel-nav-btn prev" onclick="changeSpotlightSlide('${config.id}', -1, true)">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                        <polyline points="15 18 9 12 15 6"/>
                    </svg>
                </button>
                <button class="carousel-nav-btn next" onclick="changeSpotlightSlide('${config.id}', 1, true)">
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

    const defaultFeatured = {
        thumbnail: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&fit=crop&q=80',
        name: 'Carregando Destaque...',
        resolution: '-', aspectRatio: '-', creator: 'Jamworks', id: '#'
    };
    return `
        <div class="section-header">
            <div class="section-title">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
                </svg>
                <h2>${config.title}</h2>
            </div>
        </div>
        <div class="spotlight-banner" style="background-image: url('${defaultFeatured.thumbnail}')">
            <div class="banner-content">
                <div class="banner-info">
                    <span class="tag">Destaque Recente</span>
                    <h3>${defaultFeatured.name}</h3>
                </div>
            </div>
        </div>
    `;
}

function changeSpotlightSlide(widgetId, direction, isManual = false) {
    const wrap = document.querySelector(`.spotlight-carousel-wrap[data-widget-id="${widgetId}"]`);
    if (!wrap) return;
    const total = parseInt(wrap.getAttribute('data-total') || 0);
    if (total <= 1) return;

    let currentIndex = parseInt(wrap.getAttribute('data-current-index') || 0);
    currentIndex = (currentIndex + direction + total) % total;
    wrap.setAttribute('data-current-index', currentIndex);

    updateSpotlightUI(wrap, currentIndex);
    if (isManual) startSpotlightAutoSlide();
}

function setSpotlightSlide(widgetId, index) {
    const wrap = document.querySelector(`.spotlight-carousel-wrap[data-widget-id="${widgetId}"]`);
    if (!wrap) return;
    wrap.setAttribute('data-current-index', index);
    updateSpotlightUI(wrap, index);
    startSpotlightAutoSlide();
}

function updateSpotlightUI(wrap, currentIndex) {
    const slides = wrap.querySelectorAll(".spotlight-slide");
    slides.forEach((slide, idx) => {
        if (idx === currentIndex) slide.classList.add("slide-active");
        else slide.classList.remove("slide-active");
    });

    const dots = wrap.querySelectorAll(".carousel-dot");
    dots.forEach((dot, idx) => {
        if (idx === currentIndex) dot.classList.add("active");
        else dot.classList.remove("active");
    });
}

function startSpotlightAutoSlide() {
    if (window.spotlightInterval) {
        clearInterval(window.spotlightInterval);
        window.spotlightInterval = null;
    }
    window.spotlightInterval = setInterval(() => {
        document.querySelectorAll('.spotlight-carousel-wrap').forEach(wrap => {
            const id = wrap.getAttribute('data-widget-id');
            changeSpotlightSlide(id, 1, false);
        });
    }, 6000);
}

// 2. Active Production Jobs
function renderJobsModule(config, data) {
    let jobCardsHTML = "";
    if (!data) data = [];

    data.forEach(job => {
        const priorityColor = job.priority === "Alta" ? "var(--color-danger)" : "var(--color-warning)";

        // Define dynamic visual nodes of current step
        const steps = ["Briefing", "Creation", "Review", "Approved"];
        let stepTimelineHTML = "";

        steps.forEach(st => {
            let statusClass = "";
            let displayName = st === "Creation" ? "Criação" : st === "Review" ? "Revisão" : st === "Approved" ? "Aprovado" : st;

            if (st === job.currentStep) {
                statusClass = "active";
            } else if (steps.indexOf(st) < steps.indexOf(job.currentStep)) {
                statusClass = "completed";
            }

            stepTimelineHTML += `<span class="step-node ${statusClass}">${displayName}</span>`;
        });

        // Dynamic elements from production mapping
        const customerText = job.customer || "Cliente";
        const campaignText = job.campaign || "Campanha";
        const statusText = job.statusTitle || job.currentStep || "Em Andamento";

        let browseBtnHTML = "";
        if (job.jobFolderId) {
            browseBtnHTML = `
                <button class="btn btn-primary btn-tiny" onclick="window.open('https://jamworks20.vati.rocks/content/1/navigation/${job.jobFolderId}', '_blank')" style="margin-left: 8px; display: inline-flex; align-items: center; gap: 4px;">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
                    Ver Ativos
                </button>
            `;
        }

        jobCardsHTML += `
            <div class="job-card" id="job-card-${job.id}">
                <div class="job-title-block">
                    <div class="job-icon-type">
                        ${job.type === "Vídeo" ? `
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                        ` : `
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                        `}
                    </div>
                    <div class="job-details-title">
                        <h4>${job.title}</h4>
                        <span><strong>${customerText}</strong> • ${campaignText}</span>
                    </div>
                </div>
                
                <div class="job-status-production" style="font-size: 0.82rem; color: var(--color-text-muted); display: flex; align-items: center; gap: 6px;">
                    <span class="status-indicator-dot" style="width: 7px; height: 7px; border-radius: 50%; background: var(--color-primary); display: inline-block;"></span>
                    <span>Status: <strong style="color: var(--color-text-bright);">${statusText}</strong></span>
                </div>
                
                <div class="job-progress-block">
                    <div class="progress-percentage">
                        <span>Prazo</span>
                        <span class="progress-val-text" style="color: var(--color-text-bright); font-weight: 600;">${job.deadline || 'S/D'}</span>
                    </div>
                </div>
                
                <div class="job-assignee">
                    <img src="${job.assignee.avatar}" alt="${job.assignee.name}">
                    <span>${job.assignee.name}</span>
                </div>
                
                <div class="job-actions-block">
                    <span class="badge" style="color:${priorityColor}; border-color:${priorityColor}">${job.priority}</span>
                    ${browseBtnHTML}
                </div>
            </div>
        `;
    });

    return `
        <div class="section-header">
            <div class="section-title">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                    <polyline points="14 2 14 8 20 8"/>
                    <line x1="16" y1="13" x2="8" y2="13"/>
                    <line x1="16" y1="17" x2="8" y2="17"/>
                    <polyline points="10 9 9 9 8 9"/>
                </svg>
                <h2>${config.title}</h2>
            </div>
        </div>
        <div class="jobs-list" id="jobs-production-list">
            ${jobCardsHTML}
        </div>
    `;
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
        let rawEntries = (folder.entries || []).filter(entry => !isHiddenFile(entry.name));

        if (currentFolderFilter !== 'all') {
            rawEntries = rawEntries.filter(entry => {
                const type = (entry.type || '').toLowerCase();
                const mime = (entry.mime || '').toLowerCase();
                const ext = (entry.name || '').split('.').pop().toLowerCase();

                if (currentFolderFilter === 'folder') return type === 'folder';
                if (currentFolderFilter === 'image') return type === 'image' || mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext);
                if (currentFolderFilter === 'video') return type === 'video' || mime.startsWith('video/') || ['mp4', 'mov', 'avi', 'mkv', 'webm'].includes(ext);
                if (currentFolderFilter === 'audio') return type === 'audio' || mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'aac'].includes(ext);
                if (currentFolderFilter === 'pdf') return type === 'pdf' || mime.includes('pdf') || ext === 'pdf';
                return true;
            });
        }

        if (rawEntries.length > 0) {
            rawEntries.forEach(entry => {
                const isFolder = entry.type === 'folder';
                const fileIcon = isFolder
                    ? `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`
                    : `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;

                const thumbUrl = entry.renditionUrl || entry.thumbnail || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=150&fit=crop&q=80';

                const targetLink = isFolder
                    ? (entry.link && entry.link !== '#' ? entry.link : `https://jamworks20.vati.rocks/content/1/navigation/${entry.node_id}`)
                    : (entry.link && entry.link !== '#' ? entry.link : `https://jamworks20.vati.rocks/content/1/actions/entry/info/${entry.node_id}`);
                const clickAction = `window.open('${targetLink}', '_blank')`;

                const sizeText = isFolder ? '' : (entry.filesize ? formatBytes(entry.filesize) : (entry.mime && !entry.mime.includes('folder') ? entry.mime : ''));

                entriesHTML += `
                    <div class="folder-entry-item" onclick="${clickAction}" style="cursor: pointer;">
                        <div class="entry-icon-thumb">
                            ${isFolder ? fileIcon : `<img src="${thumbUrl}" alt="${entry.name}" onerror="this.style.display='none'; this.nextElementSibling.style.display='block';"><div class="fallback-icon" style="display:none;">${fileIcon}</div>`}
                        </div>
                        <div class="entry-meta">
                            <span class="entry-name" title="${entry.name}">${entry.name}</span>
                            ${sizeText ? `<span class="entry-size">${sizeText}</span>` : ''}
                        </div>
                    </div>
                `;
            });
        } else {
            entriesHTML = `
                <div class="empty-folder-indicator" style="grid-column: 1 / -1; padding: 1.5rem; text-align: center; color: var(--color-text-muted); font-size: 0.9rem;">
                    Nenhum item nesta pasta para o filtro selecionado.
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
                    <button class="btn btn-secondary btn-tiny" onclick="window.open('https://jamworks20.vati.rocks/content/1/navigation/${folder.id}', '_blank')">Abrir no Jamworks</button>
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
            <div class="dam-filter-bar">
                <div class="filter-tabs">
                    <button class="filter-tab ${currentFolderFilter === 'all' ? 'active' : ''}" data-filter="all">Todos</button>
                    <button class="filter-tab ${currentFolderFilter === 'image' ? 'active' : ''}" data-filter="image">Imagens</button>
                    <button class="filter-tab ${currentFolderFilter === 'video' ? 'active' : ''}" data-filter="video">Vídeos</button>
                    <button class="filter-tab ${currentFolderFilter === 'audio' ? 'active' : ''}" data-filter="audio">Áudios</button>
                    <button class="filter-tab ${currentFolderFilter === 'pdf' ? 'active' : ''}" data-filter="pdf">PDFs</button>
                    <button class="filter-tab ${currentFolderFilter === 'folder' ? 'active' : ''}" data-filter="folder">Pastas</button>
                </div>
            </div>
        </div>
        <div class="folders-module-body">
            ${foldersHTML}
        </div>
    `;
}

async function openFolderViewer(folderId, folderTitle, isBackAction = false) {
    if (!folderId) return;

    const modal = document.getElementById("folder-modal");
    const modalTitle = document.getElementById("folder-modal-title");
    const modalPath = document.getElementById("folder-modal-path");
    const breadcrumbsContainer = document.getElementById("folder-modal-breadcrumbs");
    const bodyContent = document.getElementById("folder-modal-body-content");

    if (!isBackAction) {
        const isNested = folderHistory.some(item => String(item.id) === String(folderId));
        if (isNested) {
            const idx = folderHistory.findIndex(item => String(item.id) === String(folderId));
            folderHistory = folderHistory.slice(0, idx + 1);
        } else {
            folderHistory.push({ id: folderId, name: folderTitle });
        }
    }

    modalTitle.innerText = folderTitle;
    modalPath.innerText = `ID: ${folderId}`;

    breadcrumbsContainer.innerHTML = folderHistory.map((item, idx) => {
        const isLast = idx === folderHistory.length - 1;
        return `
            <span class="breadcrumb-item ${isLast ? 'active' : ''}" 
                  style="${isLast ? 'font-weight: 700; color: var(--color-primary);' : 'color: var(--color-text-muted); cursor: pointer;'}"
                  onclick="${isLast ? '' : `navigateFolderBackToIndex(${idx})`}">
                ${item.name}
            </span>
            ${isLast ? '' : '<span style="color: var(--color-text-muted); margin: 0 4px;">/</span>'}
        `;
    }).join('');

    bodyContent.innerHTML = `
        <div style="display: flex; justify-content: center; padding: 2rem;">
            <div class="loader" style="border: 3px solid rgba(255,255,255,0.05); border-top: 3px solid var(--color-primary); border-radius: 50%; width: 24px; height: 24px; animation: rotate-loader 1s linear infinite;"></div>
        </div>
    `;
    modal.classList.add("open");

    try {
        let entries = [];
        if (isSimulatedMode) {
            if (folderId === 'mock-folder-1') {
                entries = foldersModuleData[0].entries;
            } else if (folderId === 'mock-folder-2') {
                entries = foldersModuleData[1].entries;
            } else if (folderId === 'mock-folder-nested-1') {
                entries = [
                    {
                        node_id: "mock-entry-sub-1",
                        name: "Arte_Final_Aprovada_V1.pdf",
                        type: "file",
                        mime: "application/pdf",
                        thumbnail: "",
                        filesize: 4194304
                    }
                ];
            } else {
                entries = [
                    {
                        node_id: "mock-job-asset-1",
                        name: "Briefing_Aprovado.pdf",
                        type: "file",
                        mime: "application/pdf",
                        thumbnail: "",
                        filesize: 1048576
                    },
                    {
                        node_id: "mock-job-asset-2",
                        name: "Peca_Layout_Aprovado.jpg",
                        type: "file",
                        mime: "image/jpeg",
                        thumbnail: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=500&fit=crop&q=80",
                        filesize: 2097152
                    }
                ];
            }
        } else {
            const folderList = await JamworksAPI.request(`/entry/list/${folderId}`);
            entries = folderList && Array.isArray(folderList.entries) ? folderList.entries : (Array.isArray(folderList) ? folderList : []);
        }

        if (entries.length === 0) {
            bodyContent.innerHTML = `
                <div style="text-align: center; padding: 3rem; color: var(--color-text-muted);">
                    Esta pasta está vazia.
                </div>
            `;
            return;
        }

        let gridHTML = `<div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 1rem; width: 100%;">`;

        for (const entry of (entries || []).filter(e => !isHiddenFile(e.name))) {
            const isFolder = entry.type === 'folder';
            const fileIcon = isFolder
                ? `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`
                : `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;

            let thumbUrl = 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=150&fit=crop&q=80';
            if (!isFolder && entry.node_id) {
                thumbUrl = await resolveNodeThumbnail(entry.node_id);
            }

            const clickAction = isFolder
                ? `openFolderViewer('${entry.node_id}', '${entry.name.replace(/'/g, "\\'")}')`
                : `window.open('https://jamworks20.vati.rocks/content/1/actions/entry/info/${entry.node_id}', '_blank')`;

            const sizeText = isFolder ? '' : (entry.filesize ? formatBytes(entry.filesize) : (entry.mime && !entry.mime.includes('folder') ? entry.mime : ''));

            gridHTML += `
                <div class="folder-entry-item" onclick="${clickAction}" style="cursor: pointer;">
                    <div class="entry-icon-thumb">
                        ${isFolder ? fileIcon : `<img src="${thumbUrl}" alt="${entry.name}" onerror="this.style.display='none'; this.nextElementSibling.style.display='block';"><div class="fallback-icon" style="display:none;">${fileIcon}</div>`}
                    </div>
                    <div class="entry-meta">
                        <span class="entry-name" title="${entry.name}">${entry.name}</span>
                        ${sizeText ? `<span class="entry-size">${sizeText}</span>` : ''}
                    </div>
                </div>
            `;
        }
        gridHTML += `</div>`;
        bodyContent.innerHTML = gridHTML;
    } catch (e) {
        bodyContent.innerHTML = `
            <div style="text-align: center; padding: 2rem; color: var(--color-danger);">
                Erro ao carregar o conteúdo desta pasta. Verifique a conexão com o servidor.
            </div>
        `;
    }
}

// 2c. Custom Search Module Section (Multi-row Search Lines)
function renderSearchModule(config, data) {
    if (!data || data.length === 0) {
        return `
            <div class="section-header">
                <div class="section-title">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <circle cx="11" cy="11" r="8"/>
                        <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                    </svg>
                    <h2>${config.title}</h2>
                </div>
            </div>
            <div class="no-data-card" style="padding: 2.5rem; text-align: center; background: rgba(255,255,255,0.02); border-radius: var(--radius-md); border: 1px solid rgba(255,255,255,0.05)">
                <p style="color: var(--color-text-muted)">Nenhuma pesquisa configurada na planilha de conteúdo no momento.</p>
            </div>
        `;
    }

    // Standardize data structure: ensure data is an array of search query blocks
    let searchBlocks = [];
    if (data[0] && (data[0].entries !== undefined || data[0].term !== undefined)) {
        searchBlocks = data;
    } else {
        // Fallback: single flat list converted into 1 search block
        searchBlocks = [{
            id: config.id || 'search-block-0',
            title: config.title || 'Busca de Conteúdo',
            term: config.searchTerm || config.text || '',
            entries: data
        }];
    }

    let searchBlocksHTML = "";

    searchBlocks.forEach((block, bIdx) => {
        const blockId = `${config.id || 'search'}-${block.id || bIdx}`;
        const activeFilter = currentSearchFilterMap[blockId] || 'all';

        // 1. Filter out hidden files
        let filtered = (block.entries || []).filter(entry => !isHiddenFile(entry.name || entry.title));

        // 2. Sort by created_at descending (newest to oldest)
        filtered.sort((a, b) => {
            const dateA = a.created_at ? new Date(a.created_at).getTime() : 0;
            const dateB = b.created_at ? new Date(b.created_at).getTime() : 0;
            return dateB - dateA;
        });

        // 3. Apply type filter
        if (activeFilter !== 'all') {
            filtered = filtered.filter(entry => {
                const type = (entry.type || '').toLowerCase();
                const mime = (entry.mime || '').toLowerCase();
                const ext = (entry.extension || entry.name || '').split('.').pop().toLowerCase();

                if (activeFilter === 'folder') return type === 'folder';
                if (activeFilter === 'image') return type === 'image' || mime.startsWith('image/') || ['jpg', 'jpeg', 'png', 'gif', 'webp', 'svg'].includes(ext);
                if (activeFilter === 'video') return type === 'video' || mime.startsWith('video/') || ['mp4', 'mov', 'avi', 'mkv', 'webm'].includes(ext);
                if (activeFilter === 'audio') return type === 'audio' || mime.startsWith('audio/') || ['mp3', 'wav', 'ogg', 'aac'].includes(ext);
                if (activeFilter === 'pdf') return type === 'pdf' || mime.includes('pdf') || ext === 'pdf';
                return true;
            });
        }

        let cardsHTML = "";
        if (filtered.length === 0) {
            cardsHTML = `
                <div class="empty-search-indicator" style="padding: 2.5rem; text-align: center; color: var(--color-text-muted); width: 100%;">
                    Nenhum resultado encontrado para a busca "${block.term || ''}".
                </div>
            `;
        } else {
            filtered.forEach((entry) => {
                const isFolder = entry.type === 'folder';
                const fileIcon = isFolder
                    ? `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`
                    : `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;

                const thumbUrl = (entry.renditions && entry.renditions.length > 0)
                    ? entry.renditions[0]
                    : (entry.thumbnail || entry.renditionUrl || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=300&fit=crop&q=80');

                const targetLink = isFolder
                    ? (entry.link && entry.link !== '#' ? entry.link : `https://jamworks20.vati.rocks/content/1/navigation/${entry.node_id}`)
                    : (entry.link && entry.link !== '#' ? entry.link : `https://jamworks20.vati.rocks/content/1/actions/entry/info/${entry.node_id}`);

                const sizeText = isFolder ? '' : (entry.filesize ? formatBytes(entry.filesize) : (entry.mime && !entry.mime.includes('folder') ? entry.mime : ''));
                const dateText = entry.created_at ? formatDate(entry.created_at) : '';

                cardsHTML += `
                    <div class="search-card-item" onclick="window.open('${targetLink}', '_blank')" style="cursor: pointer;">
                        <div class="search-card-thumb">
                            <span class="media-tag-type">${(entry.extension || entry.type || 'MIDIA').toUpperCase()}</span>
                            ${isFolder ? fileIcon : `<img src="${thumbUrl}" alt="${entry.name}" loading="lazy" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';"><div class="fallback-icon" style="display:none; align-items:center; justify-content:center; height:100%; width:100%;">${fileIcon}</div>`}
                        </div>
                        <div class="search-card-info">
                            <h4 title="${entry.name}">${entry.name}</h4>
                            <div class="search-card-meta">
                                ${sizeText ? `<span>${sizeText}</span>` : ''}
                                ${dateText ? `<span>${dateText}</span>` : ''}
                            </div>
                        </div>
                    </div>
                `;
            });
        }

        searchBlocksHTML += `
            <div class="search-block-wrapper" style="margin-bottom: 2rem; padding: 1.5rem; border-radius: var(--radius-lg); background: rgba(255,255,255,0.015); border: 1px solid rgba(255,255,255,0.04);">
                <div class="search-block-header" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; border-bottom: 1px solid rgba(255,255,255,0.06); padding-bottom: 0.8rem;">
                    <div class="search-title-left" style="display: flex; align-items: center; gap: 0.75rem;">
                        <span style="color: var(--color-primary); display: flex; align-items: center;">
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                                <circle cx="11" cy="11" r="8"/>
                                <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                            </svg>
                        </span>
                        <h3 style="margin: 0; font-size: 1.15rem; font-weight: 600; color: var(--color-text-bright);">${block.title} ${block.term ? `<span style="font-size:0.85rem; font-weight:400; color:var(--color-text-muted);">("${block.term}")</span>` : ''}</h3>
                    </div>
                    <div class="dam-filter-bar">
                        <div class="filter-tabs">
                            <button class="search-filter-tab ${activeFilter === 'all' ? 'active' : ''}" data-widget="${blockId}" data-filter="all">Todos</button>
                            <button class="search-filter-tab ${activeFilter === 'image' ? 'active' : ''}" data-widget="${blockId}" data-filter="image">Imagens</button>
                            <button class="search-filter-tab ${activeFilter === 'video' ? 'active' : ''}" data-widget="${blockId}" data-filter="video">Vídeos</button>
                            <button class="search-filter-tab ${activeFilter === 'audio' ? 'active' : ''}" data-widget="${blockId}" data-filter="audio">Áudios</button>
                            <button class="search-filter-tab ${activeFilter === 'pdf' ? 'active' : ''}" data-filter="pdf">PDFs</button>
                        </div>
                    </div>
                </div>

                <div class="search-horizontal-scroll-container">
                    <button class="scroll-arrow-btn left" onclick="scrollSearchContainer('${blockId}', -350)">&lsaquo;</button>
                    <div class="search-cards-track" id="search-track-${blockId}">
                        ${cardsHTML}
                    </div>
                    <button class="scroll-arrow-btn right" onclick="scrollSearchContainer('${blockId}', 350)">&rsaquo;</button>
                </div>
            </div>
        `;
    });

    return `
        <div class="section-header">
            <div class="section-title">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <circle cx="11" cy="11" r="8"/>
                    <line x1="21" y1="21" x2="16.65" y2="16.65"/>
                </svg>
                <h2>${config.title}</h2>
            </div>
        </div>
        <div class="search-module-body">
            ${searchBlocksHTML}
        </div>
    `;
}

function scrollSearchContainer(widgetId, offset) {
    const track = document.getElementById(`search-track-${widgetId}`);
    if (track) {
        track.scrollBy({ left: offset, behavior: 'smooth' });
    }
}
function renderDAMModule(config, data) {
    let damCardsHTML = "";
    const filteredAssets = (data || []).filter(asset => !isHiddenFile(asset.name));

    filteredAssets.forEach(asset => {
        let previewThumbnail = "";

        // Dynamic thumbnails based on asset media types
        if (asset.hasCustomImage || asset.type === "image" || asset.type === "video") {
            previewThumbnail = `
                <img src="${asset.thumbnail || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=500&fit=crop&q=80'}" alt="${asset.name}" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';">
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
                    <div class="audio-waveform-mock">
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
                    <span style="font-size:0.75rem; font-weight:700">Visualizar PDF (${asset.pages || 1} pág)</span>
                </div>
            `;
        }

        const infoTarget = (asset.link && asset.link !== '#') ? asset.link : `https://jamworks20.vati.rocks/content/1/actions/entry/info/${asset.id}`;
        const clickAction = `window.open('${infoTarget}', '_blank')`;

        let sizeHTML = "";
        if (asset.type !== "folder" && asset.size && asset.size !== "NaN" && !String(asset.size).includes("NaN")) {
            sizeHTML = `<span>Tamanho: ${asset.size}</span>`;
        }

        let statusHTML = "";
        if (asset.status && asset.status !== "Disponível" && asset.status !== "Disponivel") {
            statusHTML = `<span style="color:var(--color-success)">${asset.status}</span>`;
        }

        damCardsHTML += `
            <div class="dam-card" id="dam-card-${asset.id}" onclick="${clickAction}" style="cursor: pointer;">
                <div class="dam-thumbnail-container">
                    <span class="media-tag-type">${(asset.type || 'MIDIA').toUpperCase()}</span>
                    ${previewThumbnail}
                </div>
                <div class="dam-info-block">
                    <h4>${asset.name}</h4>
                    ${(sizeHTML || statusHTML) ? `<div class="dam-meta-row">${sizeHTML}${statusHTML}</div>` : ''}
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
        
        <div class="dam-grid">
            ${damCardsHTML}
        </div>
    `;
}

// 4. Creative Automations
function renderAutomationsModule(config, data) {
    let cardsHTML = "";
    if (data && data.length > 0) {
        data.forEach((item, i) => {
            const imageStyle = item.image ? `style="background-image: url('${item.image}'); background-size: cover; background-position: center; border-radius: var(--radius-sm); border: none;"` : '';
            const clickAction = (item.link && item.link !== '#') ? `window.open('${item.link}', '_blank')` : `runMockAutomation('${item.id || 'auto-' + i}', '${item.title}', 'Iniciando pipeline do AI Workforce no Jamworks...')`;
            cardsHTML += `
                <div class="automation-card" id="${item.id || 'auto-' + i}" onclick="${clickAction}">
                    <div class="automation-icon" ${imageStyle}>
                        ${item.image ? '' : `
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                            <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                            <polyline points="22 4 12 14.01 9 11.01"/>
                        </svg>
                        `}
                    </div>
                    <div class="automation-details">
                        <h4>${item.title}</h4>
                        <p>${item.description}</p>
                        <span class="run-status-text">Executando automação via IA...</span>
                    </div>
                </div>
            `;
        });
    } else {
        cardsHTML = `
            <div class="automation-card" id="auto-story" onclick="runMockAutomation('auto-story', 'Redimensionar para Stories (9:16)', 'Iniciando corte inteligente de vídeos do DAM baseados em Inteligência Artificial para foco de rostos...')">
                <div class="automation-icon">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <rect x="5" y="2" width="14" height="20" rx="2" ry="2"/>
                        <line x1="12" y1="18" x2="12.01" y2="18"/>
                    </svg>
                </div>
                <div class="automation-details">
                    <h4>Redimensionar Stories AI</h4>
                    <p>Otimiza layouts 16:9 do DAM para o formato vertical 9:16 focando no sujeito principal.</p>
                    <span class="run-status-text">Executando Resize...</span>
                </div>
            </div>
            
            <div class="automation-card" id="auto-transcribe" onclick="runMockAutomation('auto-transcribe', 'Transcrição e Legenda de Vídeos', 'Lendo arquivos de vídeo no DAM e gerando legendas em português, inglês e espanhol...')">
                <div class="automation-icon">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                    </svg>
                </div>
                <div class="automation-details">
                    <h4>Legendar Vídeo</h4>
                    <p>Extrai o áudio dos vídeos do DAM, gera a transcrição e anexa arquivo SRT legendado ao ativo.</p>
                    <span class="run-status-text">Transcrevendo Áudio...</span>
                </div>
            </div>

            <div class="automation-card" id="auto-metadata" onclick="runMockAutomation('auto-metadata', 'Extração Inteligente de Metadados', 'Analisando tags visuais, cores dominantes e gerando descrição do ativo via IA...')">
                <div class="automation-icon">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                        <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"/><line x1="7" y1="7" x2="7.01" y2="7"/>
                    </svg>
                </div>
                <div class="automation-details">
                    <h4>Autotagging de Mídia</h4>
                    <p>Submete imagens e vídeos à IA para catalogar e criar palavras-chave de busca automaticamente.</p>
                    <span class="run-status-text">Mapeando Ativos...</span>
                </div>
            </div>
        `;
    }

    return `
        <div class="section-header">
            <div class="section-title">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
                    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                    <polyline points="22 4 12 14.01 9 11.01"/>
                </svg>
                <h2>${config.title}</h2>
            </div>
            <span class="badge" style="color:var(--color-success); background:rgba(16,185,129,0.1)">AI Workforce</span>
        </div>
        
        <div class="automations-grid">
            ${cardsHTML}
        </div>
    `;
}

/* ==========================================================================
   INTERACTIVE FUNCTIONS & SIMULATIONS
   ========================================================================== */

// Handle dynamic event triggers inside modular components
function attachDynamicEventListeners() {
    // Folders filter tabs
    document.querySelectorAll(".filter-tab").forEach(tab => {
        tab.addEventListener("click", (e) => {
            currentFolderFilter = e.target.getAttribute("data-filter");
            currentFilter = currentFolderFilter;
            renderDashboard();
            showToast(`Filtrando pastas por: ${currentFolderFilter.toUpperCase()}`, "info");
        });
    });

    // Search filter tabs
    document.querySelectorAll(".search-filter-tab").forEach(tab => {
        tab.addEventListener("click", (e) => {
            const wid = e.target.getAttribute("data-widget");
            const filterVal = e.target.getAttribute("data-filter");
            currentSearchFilterMap[wid] = filterVal;
            renderDashboard();
            showToast(`Filtrando busca por: ${filterVal.toUpperCase()}`, "info");
        });
    });

    // Toggle Modal to Create Job
    const createJobBtn = document.getElementById("btn-create-job-modal");
    if (createJobBtn) {
        createJobBtn.addEventListener("click", openCreateJobDialog);
    }
}

// Animate active jobs progress bars
function animateProgressBars() {
    document.querySelectorAll(".progress-bar-fill").forEach(bar => {
        const val = bar.getAttribute("data-progress");
        bar.style.width = `${val}%`;
    });
}

// Advance job stage dynamically
async function simulateWorkflowStep(jobId) {
    const job = activeJobs.find(j => j.id === jobId);
    if (!job) return;

    if (isSimulatedMode) {
        const steps = ["Briefing", "Creation", "Review", "Approved"];
        const currentIndex = steps.indexOf(job.currentStep);

        if (currentIndex < steps.length - 1) {
            job.currentStep = steps[currentIndex + 1];

            // Progress jumps up when advancing steps
            if (job.currentStep === "Review") {
                job.progress = 90;
            } else if (job.currentStep === "Approved") {
                job.progress = 100;
            } else {
                job.progress += 15;
            }

            renderDashboard();
            showToast(`Job "${job.title}" avançou para a etapa de ${job.currentStep === "Review" ? "Revisão" : job.currentStep === "Approved" ? "Aprovado!" : job.currentStep}!`, "success");
        } else {
            showToast(`Job já concluído e aprovado!`, "info");
        }
        return;
    }

    // Jamworks API Mode: advance workflow status on real job
    showToast("Avançando fluxo de trabalho no Jamworks...", "info");
    try {
        const currentStatusId = getStatusIdFromStep(job.currentStep);
        const nextStatusId = Math.min(4, currentStatusId + 1);

        if (currentStatusId >= 4) {
            showToast("O Job já está na etapa final e aprovado!", "info");
            return;
        }

        // Call PUT /job/move-to-pool
        await JamworksAPI.request('/job/move-to-pool', {
            method: 'PUT',
            body: JSON.stringify({
                pool_id: nextStatusId,
                job_id: typeof jobId === 'string' && jobId.includes('-') ? 1 : parseInt(jobId),
                status_id: nextStatusId,
                sla: 8,
                sum_sla: false
            })
        });

        showToast("Workflow do Job atualizado no Jamworks!", "success");
        await fetchJamworksData(); // Refresh list dynamically
    } catch (err) {
        showToast("Erro ao sincronizar. Atualizado localmente.", "warning");
        console.error("Jamworks move-to-pool error:", err);

        // Fallback simulated update
        const steps = ["Briefing", "Creation", "Review", "Approved"];
        const currentIndex = steps.indexOf(job.currentStep);
        if (currentIndex < steps.length - 1) {
            job.currentStep = steps[currentIndex + 1];
            job.progress = job.currentStep === "Approved" ? 100 : job.currentStep === "Review" ? 90 : job.progress + 15;
            renderDashboard();
        }
    }
}

// Run automated background tasks (supports simulated runs and Jamworks connected pipelines)
async function runMockAutomation(cardId, name, loadingText) {
    const card = document.getElementById(cardId);
    if (!card || card.classList.contains("loading")) return;

    if (!userAllowedActions.includes('execute-automations')) {
        showToast("Seu grupo de usuário não possui permissão para executar automações.", "warning");
        return;
    }

    card.classList.add("loading");
    showToast(`Automação Ativada: ${name}`, "info");

    if (isSimulatedMode) {
        // Timeout to simulate API job processing
        setTimeout(() => {
            card.classList.remove("loading");
            showToast(`Sucesso: ${name} concluído! Novo ativo adicionado ao DAM.`, "success");

            // Simulate adding a new dynamic layout or metadata item to proving generic capabilities
            if (cardId === "auto-story") {
                const hasNewAsset = damAssets.some(a => a.id === "dam-story-resize");
                if (!hasNewAsset) {
                    damAssets.push({
                        id: "dam-story-resize",
                        name: "Stories_Outfit_Vertical_AI_Resize.png",
                        type: "image",
                        thumbnail: "https://images.unsplash.com/photo-1483985988355-763728e1935b?w=500&fit=crop&q=80",
                        size: "4.1 MB",
                        resolution: "1080x1920",
                        aspectRatio: "9:16",
                        creator: "Automação AI",
                        status: "Aprovado",
                        tags: ["Resized", "Mobile", "Stories"]
                    });
                    renderDashboard();
                }
            }
        }, 2800);
        return;
    }

    // Jamworks connected mode: Trigger simulated AIWorkforce pipeline run on the node
    try {
        console.log(`Triggering Jamworks AIWorkforce pipeline run for: ${name}`);
        // We simulate a fetch pipeline request
        await new Promise(resolve => setTimeout(resolve, 2500));
        showToast(`AIWorkforce: ${name} concluído! Ativos processados com sucesso.`, "success");
        card.classList.remove("loading");
        await fetchJamworksData(); // reload
    } catch (err) {
        showToast("Erro ao processar automação AIWorkforce.", "warning");
        card.classList.remove("loading");
    }
}

// Trigger automation from asset visual card
async function triggerAutomationForAsset(assetId) {
    const asset = damAssets.find(a => a.id === assetId);
    if (!asset) return;

    if (!userAllowedActions.includes('execute-automations')) {
        showToast("Você não possui permissão para executar ações nesse ativo.", "warning");
        return;
    }

    showToast(`Enviando ${asset.name} para pipeline de automações programadas...`, "info");

    if (isSimulatedMode) {
        setTimeout(() => {
            showToast(`Metadados de ${asset.name} processados via IA!`, "success");
        }, 1500);
        return;
    }

    try {
        // Trigger Jamworks /entry/action pipeline
        console.log(`Triggering pipeline on Jamworks node: ${assetId}`);
        await new Promise(resolve => setTimeout(resolve, 1500));
        showToast(`Pipeline concluída: ${asset.name} catalogado no DAM!`, "success");
        await fetchJamworksData();
    } catch (err) {
        showToast("Erro ao processar pipeline no ativo.", "warning");
    }
}

/* ==========================================================================
   NEW JOB DIALOG MODAL SIMULATION
   ========================================================================== */

function openCreateJobDialog() {
    const modal = document.getElementById("media-modal");
    const title = document.getElementById("modal-title");
    const typeTag = document.getElementById("modal-type");
    const bodyContent = document.getElementById("modal-body-content");
    const metadataList = document.getElementById("modal-metadata");
    const actionBtn = document.getElementById("modal-action-btn");

    title.innerText = "Criar Novo Job de Produção";
    typeTag.innerText = "NOVO WORKFLOW";
    typeTag.style.background = "var(--color-primary)";

    // Inject form structure
    bodyContent.innerHTML = `
        <div style="width: 100%; display: flex; flex-direction: column; gap: 12px; text-align: left;">
            <div class="config-group">
                <label style="font-size: 0.8rem; font-weight:600;">Título da Tarefa</label>
                <input type="text" id="job-form-title" placeholder="Ex: Criar Banner Mobile BlackFriday" style="background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.1); color:white; padding:10px; border-radius:6px; font-size:0.85rem; width:100%; outline:none;" />
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
                <div class="config-group">
                    <label style="font-size: 0.8rem; font-weight:600;">Campanha</label>
                    <input type="text" id="job-form-camp" value="Geral" style="background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.1); color:white; padding:10px; border-radius:6px; font-size:0.85rem; width:100%;" />
                </div>
                <div class="config-group">
                    <label style="font-size: 0.8rem; font-weight:600;">Tipo de Mídia</label>
                    <select id="job-form-type" style="background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.1); color:white; padding:10px; border-radius:6px; font-size:0.85rem; width:100%;">
                        <option value="Imagem">Imagem Estática</option>
                        <option value="Vídeo">Vídeo / Animação</option>
                        <option value="Áudio">Spot Áudio</option>
                    </select>
                </div>
            </div>
            <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 12px;">
                <div class="config-group">
                    <label style="font-size: 0.8rem; font-weight:600;">Prioridade</label>
                    <select id="job-form-prio" style="background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.1); color:white; padding:10px; border-radius:6px; font-size:0.85rem; width:100%;">
                        <option value="Baixa">Baixa</option>
                        <option value="Média" selected>Média</option>
                        <option value="Alta">Alta</option>
                    </select>
                </div>
                <div class="config-group">
                    <label style="font-size: 0.8rem; font-weight:600;">Responsável</label>
                    <select id="job-form-user" style="background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.1); color:white; padding:10px; border-radius:6px; font-size:0.85rem; width:100%;">
                        <option value="Amanda Silva">Amanda Silva</option>
                        <option value="Lucas Rocha">Lucas Rocha</option>
                        <option value="Aline Souza">Aline Souza</option>
                        <option value="Marcio Alves">Marcio Alves</option>
                    </select>
                </div>
            </div>
        </div>
    `;

    metadataList.innerHTML = `<span class="asset-meta-pill">Módulo: <strong>Workflow Manager</strong></span>`;

    // Change dynamic CTA button
    actionBtn.innerHTML = `Iniciar Job de Produção`;
    actionBtn.onclick = submitNewJob;

    modal.classList.add("open");
}

async function submitNewJob() {
    const titleVal = document.getElementById("job-form-title").value.trim();
    const campVal = document.getElementById("job-form-camp").value.trim();
    const typeVal = document.getElementById("job-form-type").value;
    const prioVal = document.getElementById("job-form-prio").value;
    const userVal = document.getElementById("job-form-user").value;

    if (!titleVal) {
        showToast("Por favor, preencha o título do Job!", "warning");
        return;
    }

    if (isSimulatedMode) {
        // Set avatar photo matching selected user
        let userAvatar = "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=80&fit=crop&q=80";
        if (userVal === "Lucas Rocha") userAvatar = "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=80&fit=crop&q=80";
        if (userVal === "Aline Souza") userAvatar = "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=80&fit=crop&q=80";
        if (userVal === "Marcio Alves") userAvatar = "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=80&fit=crop&q=80";

        const newJob = {
            id: `job-${Date.now()}`,
            title: titleVal,
            type: typeVal,
            campaign: campVal,
            priority: prioVal,
            currentStep: "Briefing",
            progress: 10,
            assignee: {
                name: userVal,
                avatar: userAvatar
            },
            deadline: "12/Jun/2026"
        };

        activeJobs.unshift(newJob);
        renderDashboard();

        // Close modal
        document.getElementById("media-modal").classList.remove("open");
        showToast(`Novo Job "${titleVal}" iniciado com sucesso no workflow!`, "success");
        return;
    }

    showToast("Enviando solicitação de criação ao Jamworks...", "info");
    try {
        // Send request POST /job
        const res = await JamworksAPI.request('/job', {
            method: 'POST',
            body: JSON.stringify({
                job_definition_id: typeVal === 'Vídeo' ? 2 : 1,
                job_title: titleVal,
                status_id: 1, // Briefing
                campaign_id: 1,
                lane_id: 1,
                decided_sla: 48,
                start_date: new Date().toISOString(),
                end_date: new Date(Date.now() + 86400000 * 2).toISOString(),
                job_folder_id: parseInt(rootFolder) || 1,
                ref_folder_id: parseInt(rootFolder) || 1,
                mat_folder_id: parseInt(rootFolder) || 1,
                deadline: new Date(Date.now() + 86400000 * 5).toISOString()
            })
        });

        showToast(`Novo Job criado no Jamworks com ID ${res?.job_id || ''}!`, "success");
        document.getElementById("media-modal").classList.remove("open");
        await fetchJamworksData(); // refresh dashboard
    } catch (err) {
        showToast("Erro ao criar job no servidor Jamworks.", "warning");
        console.error(err);
    }
}

/* ==========================================================================
   MEDIA PREVIEW MODAL LOGIC
   ========================================================================== */

async function openMediaPreview(assetId) {
    if (!assetId) return;
    window.open(`https://jamworks20.vati.rocks/content/1/actions/entry/info/${assetId}`, '_blank');
}

/* ==========================================================================
   DEVELOPER PANEL & LAYOUT CONFIGURATOR
   ========================================================================== */

/* ==========================================================================
   JAMWORKS PLATFORM DYNAMIC STYLING AND API MANAGEMENT
   ========================================================================== */

// Injects dynamic CSS variables derived from Jamworks aspect Enablers directly into :root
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

// Convert status values from Jamworks API to Dashboard timeline statuses
function getStepFromStatus(statusId) {
    const sId = parseInt(statusId);
    if (sId === 1) return "Briefing";
    if (sId === 2) return "Creation";
    if (sId === 3) return "Review";
    if (sId === 4 || sId === 5 || sId === 6) return "Approved";
    return "Creation";
}

function getStatusIdFromStep(step) {
    switch (step) {
        case "Briefing": return 1;
        case "Creation": return 2;
        case "Review": return 3;
        case "Approved": return 4;
        default: return 1;
    }
}

function getProgressFromStatus(statusId) {
    const sId = parseInt(statusId);
    if (sId === 1) return 15;
    if (sId === 2) return 55;
    if (sId === 3) return 85;
    if (sId === 4 || sId === 5 || sId === 6) return 100;
    return 50;
}

// Format asset byte size beautifully
function formatBytes(bytes) {
    const num = Number(bytes);
    if (!num || isNaN(num) || num <= 0) return '';
    const k = 1024;
    const dm = 1;
    const sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(num) / Math.log(k));
    if (i < 0 || i >= sizes.length) return '';
    return parseFloat((num / Math.pow(k, i)).toFixed(dm)) + ' ' + sizes[i];
}

// Format API deadline strings to standard visual format
function formatDate(dateStr) {
    if (!dateStr) return '12/Jun/2026';
    try {
        const date = new Date(dateStr);
        const months = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
        return `${String(date.getDate()).padStart(2, '0')}/${months[date.getMonth()]}/${date.getFullYear()}`;
    } catch (e) {
        return '12/Jun/2026';
    }
}

// Enforce Actionset restrictions on the dynamic dashboard
function applyActionsetFiltering() {
    const createJobBtn = document.getElementById("btn-create-job-modal");
    if (createJobBtn) {
        if (!userAllowedActions.includes('create-jobs')) {
            createJobBtn.style.display = "none";
        } else {
            createJobBtn.style.display = "inline-flex";
        }
    }

    const floatingBtn = document.getElementById("floating-settings-btn");
    const headerConfigBtn = document.getElementById("toggle-config-btn");
    if (!userAllowedActions.includes('configure-layout')) {
        if (floatingBtn) floatingBtn.style.display = "none";
        if (headerConfigBtn) headerConfigBtn.style.display = "none";
    } else {
        if (floatingBtn) floatingBtn.style.display = "flex";
        if (headerConfigBtn) headerConfigBtn.style.display = "inline-flex";
    }
}

// Register visual hotkey shortcut (Ctrl + Alt + S) to launch Layout Configurator
function setupKeyBindings() {
    document.addEventListener("keydown", (e) => {
        if (e.ctrlKey && e.altKey && e.key.toLowerCase() === 's') {
            e.preventDefault();
            if (userAllowedActions.includes('configure-layout')) {
                const configSidebar = document.getElementById("config-sidebar");
                configSidebar.classList.toggle("open");
                if (configSidebar.classList.contains("open")) {
                    renderConfigControls();
                }
            } else {
                showToast("Seu grupo de usuário não possui permissão de configuração.", "warning");
            }
        }
    });
}

// Initialize active database mode (Live Connected or Offline Simulated)
async function initJamworksConnection() {
    const envStatus = document.getElementById("env-status-wrap");
    const envBadge = envStatus.querySelector(".env-badge");
    const envDetail = envStatus.querySelector(".env-detail");
    const simGroup = document.getElementById("config-sim-group");
    const jsonInfo = document.getElementById("json-info-text");

    if (isSimulatedMode) {
        console.log("Dashboard running in Simulation Mode (Offline)");
        envBadge.className = "env-badge simulation";
        envBadge.innerText = "MODO SIMULADOR";
        envDetail.innerText = "Usando banco de dados mockado local";

        setupKeyBindings();
        renderDashboard();
        return;
    }

    console.log(`Connecting to Jamworks API: ${serverAddress} (Root Folder: ${rootFolder})`);

    // Customize page header status indicators
    const statusText = document.querySelector(".status-text");
    const statusDot = document.querySelector(".status-indicator .dot");
    if (statusText) statusText.innerText = "Conectado ao Jamworks";
    if (statusDot) {
        statusDot.style.backgroundColor = "var(--color-success)";
        statusDot.style.boxShadow = "0 0 10px var(--color-success)";
    }

    if (hideHeaderParam) {
        document.body.classList.add("header-hidden");
    }

    envBadge.className = "env-badge connected";
    envBadge.innerText = "JAMWORKS CONECTADO";
    envDetail.innerText = `Folder ID: ${rootFolder}`;
    if (simGroup) simGroup.style.display = "none";
    if (jsonInfo) jsonInfo.innerText = "Esse JSON representa as configurações dinâmicas do Enabler Jamworks salvo neste folder.";

    setupKeyBindings();
    showToast("Conectado ao ecossistema Jamworks com sucesso!", "success");

    await fetchJamworksData();
}

async function resolveNodeThumbnail(nodeId, imageId, entryHint = null) {
    const targetId = imageId || nodeId;
    if (!targetId) return 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=500&fit=crop&q=80';
    if (isSimulatedMode) {
        if (String(targetId) === 'mock-entry-1') return 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=500&fit=crop&q=80';
        if (String(targetId) === 'mock-entry-2') return 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=500&fit=crop&q=80';
        if (String(targetId) === 'mock-entry-3') return 'https://images.unsplash.com/photo-1492691527719-9d1e07e534b4?w=500&fit=crop&q=80';
        if (String(targetId) === 'mock-entry-4') return 'https://images.unsplash.com/photo-1542435503-956c469947f6?w=500&fit=crop&q=80';
        return 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=500&fit=crop&q=80';
    }

    let isFolder = false;
    let hint = (imageId && String(imageId) !== String(nodeId)) ? null : entryHint;

    if (!hint) {
        try { hint = await JamworksAPI.request(`/entry/${targetId}`); } catch (e) { }
    }

    if (hint) {
        if (hint.type === 'folder') isFolder = true;
    }

    try {
        if (!isFolder) {
            try {
                const renditions = await JamworksAPI.request(`/rendition/preview/${targetId}`);
                if (renditions && Array.isArray(renditions) && renditions.length > 0 && renditions[0].url) {
                    return renditions[0].url;
                }
            } catch (e) {
                console.warn(`Could not resolve rendition preview for node ${targetId}:`, e);
            }
        }

        const entry = hint || await JamworksAPI.request(`/entry/${targetId}`);
        if (entry && entry.renditions && entry.renditions.length > 0) {
            return entry.renditions[0];
        }
    } catch (e) {
        console.warn(`Could not resolve rendition thumbnail for node ${targetId}:`, e);
    }
    return 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=500&fit=crop&q=80';
}

async function resolveNodeLink(nodeId) {
    if (!nodeId) return '#';
    if (isSimulatedMode) {
        if (String(nodeId).includes('folder')) {
            return `https://jamworks20.vati.rocks/content/1/navigation/${nodeId}`;
        }
        return `https://jamworks20.vati.rocks/content/1/actions/entry/info/${nodeId}`;
    }
    try {
        const entry = await JamworksAPI.request(`/entry/${nodeId}`);
        if (entry) {
            if (entry.type === 'folder') {
                return `https://jamworks20.vati.rocks/content/1/navigation/${nodeId}`;
            } else {
                return `https://jamworks20.vati.rocks/content/1/actions/entry/info/${nodeId}`;
            }
        }
    } catch (e) {
        console.warn(`Could not resolve entry type for link mapping of node ${nodeId}:`, e);
    }
    return `https://jamworks20.vati.rocks/content/1/actions/entry/info/${nodeId}`;
}

// Fetch files list, active production jobs list, actionsets allowed privileges, and aspects enabler configs
async function fetchJamworksData() {
    const contextNodeId = homeAssetID || rootFolder;
    try {
        // 1. Fetch Node Actionset Permissions
        try {
            const actions = await JamworksAPI.request(`/node/${contextNodeId}/action`);
            if (actions) {
                userAllowedActions = Array.isArray(actions) ? actions : (actions.allowed_actions || userAllowedActions);
                console.log("Loaded actionset permissions:", userAllowedActions);
            }
        } catch (err) {
            console.warn("Could not query Actionsets, using default privileges:", err);
        }

        // 2. Fetch Enabler configuration (Theme & Layout)
        try {
            const enablers = await JamworksAPI.request(`/enabler/node/${contextNodeId}?filter[type]=home_setup`);
            const enablerList = enablers && Array.isArray(enablers.items) ? enablers.items : (Array.isArray(enablers) ? enablers : []);
            activeEnabler = enablerList.find(e => e.enabler_type === 'home_setup' || e.aspect_key === 'home_config' || e.enabler_type === 'home-config');
            if (activeEnabler) {
                console.log("Loaded Jamworks Enabler dynamic config:", activeEnabler);
                let parsedParams = {};
                try {
                    let cleanString = typeof activeEnabler.enabler_params === 'string'
                        ? activeEnabler.enabler_params
                        : JSON.stringify(activeEnabler.enabler_params);
                    // Remove trailing commas to prevent JSON.parse errors
                    cleanString = cleanString.replace(/,\s*([\]}])/g, '$1');
                    parsedParams = JSON.parse(cleanString);
                } catch (e) {
                    console.warn("Failed to parse enabler_params JSON:", e);
                    parsedParams = activeEnabler.enabler_params;
                }

                if (parsedParams) {
                    if (Array.isArray(parsedParams)) {
                        currentLayout = parsedParams;
                    } else if (parsedParams.layout) {
                        currentLayout = parsedParams.layout;
                    }
                    if (parsedParams.theme || parsedParams.typography) {
                        applyDynamicStyles(parsedParams);
                    }
                    if (parsedParams.css) {
                        const style = document.createElement('style');
                        style.textContent = parsedParams.css;
                        document.head.appendChild(style);
                    }
                }
            }
        } catch (err) {
            console.warn("Could not load Enablers, keeping simulated default configurations:", err);
        }

        applyActionsetFiltering();

        if (homeAssetID) {
            console.log("Fetching dynamic DSL layout tabs from Excel spreadsheet...");

            // Reset data arrays to empty/loading state
            spotlightAssets = [];
            foldersModuleData = [];
            damAssets = [];
            miniblogAssets = [];
            automationAssets = [];
            headerAssets = [];

            // Initial render of empty/loading skeleton layout
            renderDashboard();

            const updateModuleUI = (moduleId) => {
                const moduleConfig = currentLayout.find(m => m.id === moduleId);
                if (!moduleConfig || !moduleConfig.active) return;

                let moduleHTML = "";
                switch (moduleId) {
                    case "header": moduleHTML = renderHeaderModule(moduleConfig); break;
                    case "spotlight": moduleHTML = renderSpotlightModule(moduleConfig); break;
                    case "miniblog": moduleHTML = renderMiniblogModule(moduleConfig); break;
                    case "jobs": moduleHTML = renderJobsModule(moduleConfig); break;
                    case "dam": moduleHTML = renderDAMModule(moduleConfig); break;
                    case "automations": moduleHTML = renderAutomationsModule(moduleConfig); break;
                    case "folders": moduleHTML = renderFoldersModule(moduleConfig); break;
                }
                if (moduleHTML) {
                    const sectionWrapper = document.getElementById(`section-dom-${moduleId}`);
                    if (sectionWrapper) {
                        sectionWrapper.innerHTML = moduleHTML;
                        attachDynamicEventListeners();
                        if (moduleId === "spotlight") startSpotlightAutoSlide();
                        setTimeout(animateProgressBars, 100);
                    }
                }
            };

            // Single Sheet Data Load Architecture (Aba Única)
            try {
                const sheetData = await JamworksAPI.request(`/file/${homeAssetID}/export?sheet_name=conteudo&format=json&skip=0`);
                if (Array.isArray(sheetData) && sheetData.length > 0) {

                    // Group rows by widget_id
                    const groups = {};
                    sheetData.forEach(row => {
                        const wid = row.widget_id;
                        if (!wid) return;
                        if (!groups[wid]) groups[wid] = [];
                        groups[wid].push(row);
                    });

                    // Process each widget_id group according to layout config type
                    await Promise.all(Object.keys(groups).map(async (wid) => {
                        const config = currentLayout.find(m => m.id === wid);
                        if (!config) return;

                        const type = config.type || config.id;
                        const rows = groups[wid];

                        let data = [];

                        if (type === 'spotlight' || type === 'miniblog' || type === 'automations' || type === 'header') {
                            data = await Promise.all(rows.map(async (row, i) => {
                                let imageUrl = row.image_url || null;
                                const imageNodeId = row.image_id || row.node_id;
                                if (imageNodeId) {
                                    imageUrl = await resolveNodeThumbnail(imageNodeId, null, true);
                                }
                                // Fallback images if not found
                                if (!imageUrl) {
                                    if (type === 'miniblog') imageUrl = i % 2 === 0 ? 'https://images.unsplash.com/photo-1542435503-956c469947f6?w=800&fit=crop&q=80' : 'https://images.unsplash.com/photo-1493612276216-ee3925520721?w=800&fit=crop&q=80';
                                    else if (type === 'spotlight') imageUrl = 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?w=1200&fit=crop&q=80';
                                }

                                const finalLink = row.link && row.link !== '#' ? row.link : (row.node_id ? await resolveNodeLink(row.node_id) : '#');

                                return {
                                    id: row.node_id || `${type}-${i}`,
                                    title: row.title || (type === 'header' ? 'Home' : 'Item'),
                                    description: row.description || row.text,
                                    text: row.text,
                                    CTA: row.CTA || 'Acessar',
                                    link: finalLink,
                                    image: imageUrl,
                                    date: row.date || new Date().toLocaleDateString('pt-BR'),
                                    tag: row.tag || 'Tags'
                                };
                            }));
                        } else if (type === 'dam') {
                            data = await Promise.all(rows.map(async (row, i) => {
                                const targetNodeId = row.node_id;
                                let thumbUrl = 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=500&fit=crop&q=80';
                                let assetType = 'image';
                                let fileSizeStr = 'Ativo DAM';
                                let entryName = row.title || `Ativo DAM ${i}`;
                                let entryResolution = 'Visualizar';
                                let entryAspectRatio = 'Disponível';

                                if (targetNodeId) {
                                    try {
                                        const entry = await JamworksAPI.request(`/entry/${targetNodeId}`);
                                        if (entry) {
                                            entryName = row.title || entry.name;
                                            if (entry.type === 'folder') assetType = 'folder';
                                            else if (entry.mime) {
                                                const mime = entry.mime.toLowerCase();
                                                if (mime.startsWith('image/')) assetType = 'image';
                                                else if (mime.startsWith('video/')) assetType = 'video';
                                                else if (mime.startsWith('audio/')) assetType = 'audio';
                                                else if (mime.includes('pdf')) assetType = 'pdf';
                                            }
                                            if (entry.filesize) fileSizeStr = formatBytes(entry.filesize);
                                            if (entry.extension) entryAspectRatio = entry.extension.toUpperCase();
                                            if (entry.mime) entryResolution = entry.mime;
                                        }
                                    } catch (e) { console.warn(`Error DAM entry ${targetNodeId}:`, e); }
                                }

                                if (row.image_id || targetNodeId) {
                                    thumbUrl = await resolveNodeThumbnail(targetNodeId, row.image_id);
                                }
                                const finalLink = row.link && row.link !== '#' ? row.link : (targetNodeId ? await resolveNodeLink(targetNodeId) : '#');

                                return {
                                    id: targetNodeId || `dam-${i}`,
                                    name: entryName,
                                    type: assetType,
                                    thumbnail: thumbUrl,
                                    hasCustomImage: !!row.image_id,
                                    size: fileSizeStr,
                                    resolution: entryResolution,
                                    aspectRatio: entryAspectRatio,
                                    creator: row.creator || 'Jamworks',
                                    status: row.status || 'Disponível',
                                    tags: row.tags ? row.tags.split(',') : ['DAM', assetType],
                                    link: finalLink
                                };
                            }));
                        } else if (type === 'folders') {
                            data = await Promise.all(rows.map(async (row) => {
                                const folderNodeId = row.folder_id || row.node_id;
                                const title = row.title || 'Pasta';
                                let entries = [];

                                if (!isSimulatedMode && folderNodeId) {
                                    try {
                                        const folderList = await JamworksAPI.request(`/entry/list/${folderNodeId}`);
                                        const rawEntries = folderList && Array.isArray(folderList.entries) ? folderList.entries : (Array.isArray(folderList) ? folderList : []);
                                        entries = await Promise.all(rawEntries.map(async (entry) => {
                                            const isFolder = entry.type === 'folder';
                                            const thumbUrl = await resolveNodeThumbnail(entry.node_id, null, entry);
                                            const link = isFolder
                                                ? `https://jamworks20.vati.rocks/content/1/navigation/${entry.node_id}`
                                                : `https://jamworks20.vati.rocks/content/1/actions/entry/info/${entry.node_id}`;

                                            return {
                                                node_id: entry.node_id,
                                                name: entry.name,
                                                type: entry.type,
                                                mime: entry.mime,
                                                filesize: entry.filesize,
                                                thumbnail: thumbUrl,
                                                link: link
                                            };
                                        }));
                                    } catch (e) { console.warn(`Error folder ${folderNodeId}:`, e); }
                                } else if (isSimulatedMode) {
                                    entries = [{
                                        node_id: `mock-file-${folderNodeId}`,
                                        name: "Arquivo_Simulado.jpg",
                                        type: "file",
                                        mime: "image/jpeg",
                                        filesize: 1048576,
                                        thumbnail: "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=150&fit=crop&q=80",
                                        link: "#"
                                    }];
                                }
                                return {
                                    id: folderNodeId,
                                    title: title,
                                    entries: entries
                                };
                            }));
                        } else if (type === 'search') {
                            data = await Promise.all(rows.map(async (row) => {
                                const baseNodeId = row.folder_id || row.node_id || row.base_node_id || rootFolder || 1;
                                const searchTerm = row.text || row.term || row.query || row.searchTerm || row.title || '';
                                const title = row.title || row.header || (searchTerm ? `Pesquisa: "${searchTerm}"` : 'Busca de Conteúdo');
                                let searchResults = [];

                                if (!isSimulatedMode && searchTerm) {
                                    try {
                                        const path = `/search?term=${encodeURIComponent(searchTerm)}&filters[base_node_id]=${encodeURIComponent(baseNodeId)}`;
                                        const res = await JamworksAPI.request(path);
                                        const rawResults = Array.isArray(res) ? res : (res?.data || res?.entries || []);
                                        searchResults = rawResults.map(item => ({
                                            node_id: item.node_id || item.id,
                                            name: item.name || item.title || 'Ativo',
                                            type: item.type || (item.mime && item.mime.startsWith('image/') ? 'image' : (item.mime && item.mime.startsWith('video/') ? 'video' : 'file')),
                                            mime: item.mime || item.mime_type,
                                            extension: item.extension || (item.name ? item.name.split('.').pop() : ''),
                                            filesize: item.filesize || item.size,
                                            created_at: item.created_at || item.created,
                                            renditions: item.renditions || (item.thumbnail ? [item.thumbnail] : [])
                                        }));
                                    } catch (e) {
                                        console.warn(`Error fetching search results for term ${searchTerm} on node ${baseNodeId}:`, e);
                                    }
                                } else if (isSimulatedMode) {
                                    searchResults = searchModuleData[0]?.entries || [];
                                }

                                return {
                                    id: `search-row-${baseNodeId}-${searchTerm}`,
                                    baseNodeId: baseNodeId,
                                    title: title,
                                    term: searchTerm,
                                    entries: searchResults
                                };
                            }));
                        } else if (type === 'jobs') {
                            // Can populate from jobs API later, or mix custom sheet overrides.
                            data = rows;
                        }

                        contentMap[wid] = data;
                        updateModuleUI(wid);
                    }));

                    console.log("Single sheet 'conteudo' loaded and distributed to widgets!");
                } else {
                    console.warn("Conteudo sheet returned empty or invalid format.");
                }
            } catch (e) {
                console.warn("Could not load unified conteudo sheet:", e);
            }

        } else {
            // Original folder-based retrieval (DAM Quick Access)
            try {
                const contents = await JamworksAPI.request(`/node/${rootFolder}/list?systemfields=true`);
                if (contents && Array.isArray(contents.nodes || contents)) {
                    const list = contents.nodes || contents;
                    if (list.length > 0) {
                        damAssets = list.map((node, i) => {
                            const mime = node.mime_type || '';
                            let type = 'image';
                            if (mime.includes('video') || node.node_type === 'video') type = 'video';
                            else if (mime.includes('audio') || node.node_type === 'audio') type = 'audio';
                            else if (mime.includes('pdf') || node.node_type === 'pdf') type = 'pdf';

                            return {
                                id: node.node_id || node.id || `dam-${i}`,
                                name: node.node_name || node.title || `Arquivo_${i}`,
                                type: type,
                                thumbnail: node.thumbnail_url || (type === 'image' ? 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=500&fit=crop&q=80' : ''),
                                size: formatBytes(node.size || node.bytes || 0),
                                resolution: node.resolution || '1920x1080',
                                aspectRatio: node.aspect_ratio || '16:9',
                                duration: node.duration || '',
                                pages: node.pages || 1,
                                creator: node.created_by_name || 'Jamworks',
                                status: node.status || 'Aprovado',
                                tags: node.tags || ['Asset']
                            };
                        });
                        console.log("DAM Assets populated from Jamworks nodes list:", damAssets);
                    }
                }
            } catch (err) {
                console.warn("Could not retrieve contents list, using simulated DAM assets:", err);
            }
        }

        // 4. Fetch Active Production Jobs (common for both modes)
        try {
            const jobsData = await JamworksAPI.request('/job?order=job_id&direction=DESC&limit=20');
            if (jobsData) {
                const list = jobsData.items || jobsData.jobs || (Array.isArray(jobsData) ? jobsData : []);
                if (list.length > 0) {
                    activeJobs = list.map((job, i) => {
                        return {
                            id: job.job_id || `job-${i}`,
                            title: job.job_title || job.name || `Job de Criação ${i}`,
                            type: job.type || (job.job_definition_id === 2 ? 'Vídeo' : 'Imagem'),
                            campaign: (job.fields && job.fields.campaign_title) ? job.fields.campaign_title : (job.campaign_name || 'Campanha Jamworks'),
                            priority: job.priority || 'Média',
                            currentStep: getStepFromStatus(job.status_id),
                            progress: getProgressFromStatus(job.status_id),
                            assignee: {
                                name: job.assignee_name || 'Equipe',
                                avatar: job.assignee_avatar || 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=80&fit=crop&q=80'
                            },
                            deadline: formatDate(job.deadline)
                        };
                    });
                    console.log("Jobs populated from Jamworks Jobs API list:", activeJobs);
                    contentMap["jobs"] = activeJobs;
                }
            }
        } catch (err) {
            console.warn("Could not retrieve active jobs, using simulated production list:", err);
            contentMap["jobs"] = activeJobs;
        }

        renderDashboard();
    } catch (e) {
        showToast("Falha ao sincronizar com ecossistema Jamworks. Rodando modo local.", "warning");
        console.error("Jamworks sync failed:", e);
        renderDashboard();
    }
}

// Push updated Layout and CSS dynamic variables back to Jamworks Node Enablers aspect
async function saveJamworksConfig() {
    if (isSimulatedMode) {
        showToast("Configurações salvas nos metadados do DAM com sucesso!", "success");
        return;
    }

    showToast("Salvando layout no Enabler Jamworks...", "info");
    try {
        const bodyParams = {
            layout: currentLayout,
            theme: {
                primaryColor: getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim(),
                secondaryColor: getComputedStyle(document.documentElement).getPropertyValue('--color-secondary').trim(),
                backgroundColor: getComputedStyle(document.documentElement).getPropertyValue('--color-bg-darker').trim(),
                cardBackground: getComputedStyle(document.documentElement).getPropertyValue('--color-card-bg').trim()
            },
            typography: {
                fontFamily: getComputedStyle(document.documentElement).getPropertyValue('--font-family').trim()
            }
        };

        if (activeEnabler) {
            await JamworksAPI.request(`/enabler/${activeEnabler.enabler_id}`, {
                method: 'PUT',
                body: JSON.stringify({
                    tenant_id: activeEnabler.tenant_id || 1,
                    title: activeEnabler.title || "Aspect Home CRM Layout Config",
                    aspect_key: "home_config",
                    enabler_type: "home-config",
                    enabler_params: JSON.stringify(bodyParams)
                })
            });
            showToast("Configurações salvas no Enabler Jamworks com sucesso!", "success");
        } else {
            const contextNodeId = homeAssetID || rootFolder;
            const newEnabler = await JamworksAPI.request('/enabler', {
                method: 'POST',
                body: JSON.stringify({
                    tenant_id: 1,
                    node_id: contextNodeId,
                    filter_id: null,
                    title: "Aspect Home CRM Layout Config",
                    aspect_key: "home_config",
                    enabler_type: "home-config",
                    enabler_params: JSON.stringify(bodyParams)
                })
            });
            if (newEnabler && newEnabler.enabler_id) {
                activeEnabler = newEnabler;
            }
            showToast("Novo Enabler criado e salvo no Jamworks com sucesso!", "success");
        }
    } catch (err) {
        showToast("Erro ao salvar configuração no servidor. Rodando offline.", "warning");
        console.error("Failed to save Jamworks config:", err);
    }
}

/* ==========================================================================
   DEVELOPER PANEL & LAYOUT CONFIGURATOR
   ========================================================================== */

function initializeConfigurator() {
    const configSidebar = document.getElementById("config-sidebar");
    const toggleConfigBtn = document.getElementById("toggle-config-btn");
    const closeConfigBtn = document.getElementById("close-config-btn");
    const saveConfigBtn = document.getElementById("save-config-btn");
    const clientGroupSelect = document.getElementById("config-client-group");
    const copyJsonBtn = document.getElementById("copy-json-btn");

    // Open/Close slide actions
    toggleConfigBtn.addEventListener("click", () => {
        configSidebar.classList.add("open");
        renderConfigControls();
    });

    closeConfigBtn.addEventListener("click", () => {
        configSidebar.classList.remove("open");
    });

    // Close sidebars on outside clicks
    document.addEventListener("click", (e) => {
        const floatingBtn = document.getElementById("floating-settings-btn");
        if (!configSidebar.contains(e.target) &&
            !toggleConfigBtn.contains(e.target) &&
            (!floatingBtn || !floatingBtn.contains(e.target)) &&
            configSidebar.classList.contains("open")) {
            configSidebar.classList.remove("open");
        }
    });

    // Close preview modal on click
    const modal = document.getElementById("media-modal");
    document.getElementById("modal-close-btn").addEventListener("click", () => {
        modal.classList.remove("open");

        // Stop audio/video playing on close
        const video = modal.querySelector("video");
        if (video) video.pause();
        const audio = modal.querySelector("audio");
        if (audio) audio.pause();
    });

    modal.addEventListener("click", (e) => {
        if (e.target === modal) {
            modal.classList.remove("open");
            const video = modal.querySelector("video");
            if (video) video.pause();
            const audio = modal.querySelector("audio");
            if (audio) audio.pause();
        }
    });

    // Handle dropdown client groups selector
    clientGroupSelect.addEventListener("change", (e) => {
        const group = e.target.value;
        currentLayout = [...layoutPresets[group]];

        // Dynamic group badges
        document.getElementById("client-group-badge").innerText = `Grupo: ${group}`;

        renderDashboard();
        renderConfigControls();
        showToast(`Layout adaptado para a visão: ${group}!`, "info");
    });

    // Copy JSON config
    copyJsonBtn.addEventListener("click", () => {
        const rawJson = JSON.stringify(currentLayout, null, 4);
        navigator.clipboard.writeText(rawJson)
            .then(() => showToast("JSON copiado para a área de transferência!", "success"))
            .catch(() => showToast("Erro ao copiar JSON.", "warning"));
    });

    // Save configurations
    saveConfigBtn.addEventListener("click", async () => {
        configSidebar.classList.remove("open");
        await saveJamworksConfig();
    });

    // Wire floating gear settings button
    const floatingBtn = document.getElementById("floating-settings-btn");
    if (floatingBtn) {
        floatingBtn.addEventListener("click", () => {
            configSidebar.classList.toggle("open");
            if (configSidebar.classList.contains("open")) {
                renderConfigControls();
            }
        });
    }

    // Initialize Jamworks integration & dynamic config fetch
    initJamworksConnection();
}

// Generate reordering list controls in side panel
function renderConfigControls() {
    const listContainer = document.getElementById("config-module-list");
    listContainer.innerHTML = "";

    // Sort by order parameter for display
    const sortedForConfig = [...currentLayout].sort((a, b) => a.order - b.order);

    sortedForConfig.forEach((mod, displayIndex) => {
        let displayName = "";
        switch (mod.id) {
            case "spotlight": displayName = "Destaque (Banner)"; break;
            case "miniblog": displayName = "Miniblog & Novidades"; break;
            case "jobs": displayName = "Jobs Ativos (Workflows)"; break;
            case "dam": displayName = "Mídia Recente (DAM)"; break;
            case "automations": displayName = "Automações Rápidas"; break;
            case "folders": displayName = "Listagem de Pastas"; break;
            case "search": displayName = "Busca de Conteúdo (Search)"; break;
        }

        const controlItem = document.createElement("div");
        controlItem.className = "config-control-item";
        controlItem.innerHTML = `
            <div class="control-info">
                <span class="order-badge" style="background:rgba(255,255,255,0.05); padding: 2px 6px; border-radius: 4px; font-size: 0.7rem">${displayIndex + 1}</span>
                <span>${displayName}</span>
            </div>
            <div class="control-actions">
                <!-- Toggle Switches -->
                <label class="switch">
                    <input type="checkbox" id="toggle-active-${mod.id}" ${mod.active ? 'checked' : ''} onchange="toggleModuleActive('${mod.id}')">
                    <span class="slider"></span>
                </label>
                
                <!-- Reordering arrows -->
                <div class="reorder-btns">
                    <button class="btn-arrow" onclick="moveModule('${mod.id}', -1)" ${displayIndex === 0 ? 'disabled' : ''} title="Subir">▲</button>
                    <button class="btn-arrow" onclick="moveModule('${mod.id}', 1)" ${displayIndex === sortedForConfig.length - 1 ? 'disabled' : ''} title="Descer">▼</button>
                </div>
            </div>
        `;
        listContainer.appendChild(controlItem);
    });

    // Update JSON print panel
    document.getElementById("json-preview").innerText = JSON.stringify(currentLayout, null, 4);
}

// Enable/Disable module
function toggleModuleActive(moduleId) {
    const target = currentLayout.find(m => m.id === moduleId);
    if (target) {
        target.active = !target.active;
        renderDashboard();
        renderConfigControls();
        showToast(`Módulo ${moduleId.toUpperCase()} ${target.active ? 'ativado' : 'desativado'}!`, "info");
    }
}

// Move modules order indices
function moveModule(moduleId, direction) {
    const sorted = [...currentLayout].sort((a, b) => a.order - b.order);
    const currentIndex = sorted.findIndex(m => m.id === moduleId);
    const targetIndex = currentIndex + direction;

    if (targetIndex >= 0 && targetIndex < sorted.length) {
        // Swap their designated ordering fields
        const temp = sorted[currentIndex].order;
        sorted[currentIndex].order = sorted[targetIndex].order;
        sorted[targetIndex].order = temp;

        // Reassign the main layout array
        currentLayout = sorted;

        renderDashboard();
        renderConfigControls();
        showToast(`Layout reordenado!`, "info");
    }
}

/* ==========================================================================
   TOAST ALERTS SYSTEM
   ========================================================================== */

function showToast(message, type = "success") {
    const container = document.getElementById("toast-container");
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;

    let iconHTML = "";
    if (type === "success") {
        iconHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--color-success)" stroke-width="2.5"><polyline points="20 6 9 17 4 12"/></svg>`;
    } else if (type === "info") {
        iconHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--color-primary)" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`;
    } else if (type === "warning") {
        iconHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--color-warning)" stroke-width="2.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
    }

    toast.innerHTML = `
        <div class="toast-icon">${iconHTML}</div>
        <div class="toast-msg">${message}</div>
    `;

    container.appendChild(toast);

    // Fade and remove toast automatically
    setTimeout(() => {
        toast.style.opacity = "0";
        toast.style.transform = "translateX(30px)";
        toast.style.transition = "all 0.35s ease";
        setTimeout(() => toast.remove(), 350);
    }, 3500);
}

/* ==========================================================================
   INITIALIZATION
   ========================================================================== */

window.addEventListener("DOMContentLoaded", () => {
    if (!token) {
        showLoginScreen();
    } else {
        proceedWithInitialization();
    }
});

function proceedWithInitialization() {
    initializeConfigurator();
}

function showLoginScreen() {
    const loginOverlay = document.getElementById('login-overlay');
    if (loginOverlay) loginOverlay.style.display = 'flex';

    const form = document.getElementById('login-form');
    if (form) {
        form.addEventListener('submit', async (e) => {
            e.preventDefault();
            const user = document.getElementById('login-username').value;
            const pass = document.getElementById('login-password').value;
            const errorDiv = document.getElementById('login-error');
            const submitBtn = document.getElementById('login-submit-btn');

            errorDiv.style.display = 'none';
            submitBtn.disabled = true;
            submitBtn.innerText = 'Autenticando...';

            try {
                const res = await fetch(`${coreAddress}/auth/login`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ username: user, password: pass })
                });

                if (!res.ok) {
                    if (res.status === 401) throw new Error('Usuário ou senha incorretos');
                    throw new Error('Falha na autenticação');
                }

                const data = await res.json();
                if (data.token) {
                    token = data.token;

                    const newUrl = new URL(window.location.href);
                    newUrl.searchParams.set('token', token);
                    window.history.pushState({}, '', newUrl);

                    isSimulatedMode = !(token && (rootFolder || homeAssetID));
                    loginOverlay.style.display = 'none';
                    proceedWithInitialization();
                } else {
                    throw new Error('Token não recebido');
                }
            } catch (err) {
                errorDiv.innerText = err.message || 'Erro de autenticação. Verifique suas credenciais.';
                errorDiv.style.display = 'block';
            } finally {
                submitBtn.disabled = false;
                submitBtn.innerText = 'Entrar';
            }
        });
    }
}
