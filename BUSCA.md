# Busca contextual e conteúdo real

A aplicação continua estática: sirva `index.html`, `app.js`, `search-widget.js` e
`style.css` juntos. Não há compilação, banco local ou dados de demonstração.

## Conexão e configuração

A URL deve fornecer `token` (ou `app-token`) e `homeAssetID` (ou `rootFolder`).
`serverAddress` mantém a convenção legada de conexão. Para endereços explícitos,
use o objeto `api` descrito abaixo. O número em `/content/{id}/...`
é o **application ID**, não o `tenant_id` retornado nos ativos. Configure os
aplicativos de destino no Enabler:

```json
{
  "navigation": {
    "contents_application_id": 17,
    "jobs_application_id": 23,
    "base_url": "https://jamworks20.vati.rocks"
  },
  "layout": []
}
```

Os IDs acima são exemplos; use os IDs reais das aplicações. `base_url` é opcional;
por padrão, deriva de `serverAddress`, removendo o sufixo do serviço. Para destinos
em hosts diferentes, use `contents_base_url` e `jobs_base_url`.
`contentsApplicationId` e `jobsApplicationId` na URL permitem sobrescrever os IDs
configurados. Não há fallback para `tenant_id` nem para application ID 1.
Sem o destino configurado, a página informa o problema e não fabrica links.
O atalho “Entregáveis” usa os IDs de Jobs, Contents e Business; veja JOBS.md.

Esses campos controlam **links de navegação**. Não alteram a API, banco ou sessão
consultados; os endereços de conexão ficam no objeto `api`.
O acesso aos serviços continua sujeito à sessão e às permissões do Jamworks.

### Endereços explícitos de API

Adicione `api` ao objeto existente do Enabler, preservando layout, CSS e navigation:

```json
{
  "api": {
    "node": "https://api-jamworks20-node.vati.rocks",
    "content": "https://api-jamworks20-content.vati.rocks",
    "job": "https://api-jamworks20-job.vati.rocks",
    "core": "https://api-jamworks20-core.vati.rocks",
    "business": "https://api-jamworks20-business.vati.rocks"
  }
}
```

Esses nomes são exemplos de configuração: confirme com a infra quais DNS já
estão disponíveis, com HTTPS válido e CORS para a origem da home. O nome `api-`
sozinho não garante resolução pública quando a VPN está conectada.

A primeira leitura do Enabler ainda não conhece o objeto `api`. Por isso, a URL
do iframe deve incluir `nodeApiUrl=https%3A%2F%2Fapi-jamworks20-node.vati.rocks`.
Mantenha `serverAddress` e `navigation.base_url` apontando para o webapp.

Prioridade por serviço: parâmetro `<serviço>ApiUrl` na URL, depois `api.<serviço>`.
Exemplos: `nodeApiUrl`, `contentApiUrl`, `jobApiUrl`. Os endereços são usados
literalmente, sem reescrever hostnames. Aceitam HTTPS e prefixo de caminho,
mas não usuário/senha, query ou fragmento.

Sem objeto `api`, os serviços não sobrescritos seguem o comportamento legado.
Com objeto `api`, um serviço utilizado sem endereço gera erro de configuração;
não há retorno silencioso para o DNS antigo. Uma falha no endpoint explícito
também não provoca tentativa em outro servidor.

Hoje a home consulta Node, Contents e Jobs. Core e Business podem ser declarados
para manter o mapa do ambiente, mas não são consultados pelo cliente atual:
o token continua chegando pela URL e o atalho Business é navegação no webapp.

O layout vem do Enabler `home_setup`. São aceitos o array legado de widgets e o
objeto `{ "layout": [...] }`. A gravação mantém `home_setup`, o `aspect_key` e as
outras configurações carregadas, incluindo tema, tipografia e CSS. O editor atual
permite ativar/desativar e reordenar widgets; os exemplos abaixo devem ser
adicionados à configuração no Jamworks, pois não foi incluído um editor de novos
widgets nesta alteração.

A exportação da planilha permanece única. A aba padrão é `conteudo`; para uma aba
com acento, configure `"sheet_name": "conteúdo"` no objeto do Enabler.

## Busca digitada pelo usuário

Acrescente um widget ao layout do Enabler:

```json
{
  "id": "busca_materiais",
  "type": "search",
  "title": "Encontre materiais",
  "active": true,
  "order": 1,
  "columns": 12
}
```

Na aba de conteúdo, acrescente uma linha:

| widget_id | node_id | term | show_input | auto_search | placeholder |
| --- | --- | --- | --- | --- | --- |
| busca_materiais | 2605233 | | true | false | Buscar nesta área |

Substitua o ID pelo node da raiz desejada. A raiz é obrigatória: não há fallback
para uma busca global quando ela não foi configurada. A busca acontece ao enviar
o formulário, não a cada tecla. Cada instância mantém consulta e resultados
independentes.

## Consulta predefinida

Exemplo de widget que busca `pdf` automaticamente e oculta o formulário:

```json
{
  "id": "documentos_jobs",
  "type": "search",
  "title": "Documentos dos jobs",
  "active": true,
  "order": 2,
  "columns": 12,
  "node_id": 2605233,
  "term": "pdf",
  "show_input": false,
  "auto_search": true,
  "sort": "newest",
  "date_field": "created_at"
}
```

Use como `node_id` a raiz que contém as pastas dos jobs. O exemplo não descobre
nem reúne automaticamente pastas de jobs de outras raízes.

Os parâmetros também podem ficar na linha da planilha. Valores não vazios da
linha prevalecem sobre os do widget no Enabler. Use **uma linha por widget de
busca**. `term` segue a semântica do Contents: pesquisar `pdf` é uma busca textual,
não equivale a um filtro MIME garantido.

| Campo | Comportamento |
| --- | --- |
| `node_id` | ID numérico da raiz da busca; obrigatório |
| `term` | Termo predefinido; opcional quando o formulário está visível |
| `show_input` | `true` por padrão; `false` oculta o formulário |
| `auto_search` | Por padrão, executa ao carregar se houver `term` |
| `placeholder` | Texto de orientação do campo |
| `sort` | `relevance` mantém a ordem da API; `newest`/`oldest` ordenam por data |
| `date_field` | `created_at` por padrão ou `updated_at` |

## Contrato da API e limite da ordenação

A busca usa o endpoint confirmado:

```text
GET /search?term=png&filters[base_node_id]=2605233
```

A chamada vai para o serviço Contents com o token da sessão. O retorno informado
é um array de entries com `node_id`, `tenant_id`, `name`, `type`, `mime`,
`filesize`, `created_at`, `updated_at` e `renditions`. As miniaturas são lidas do
próprio retorno, sem outra consulta por resultado. Pastas abrem a navegação do
Contents; arquivos abrem a página de informações do ativo.

**Não foram confirmados parâmetros de paginação ou ordenação no servidor.**
Por isso, `newest` e `oldest` ordenam somente o array recebido, com datas ausentes
ou inválidas ao final. A interface informa esse limite. Não se presume que a
resposta represente todos os resultados existentes. Para ordenação global e
paginação, será necessário confirmar esses parâmetros no Contents.

## Erros e ausência de conteúdo

- Ausência de token/contexto: orientação de conexão, sem conteúdo demonstrativo.
- Enabler ausente ou JSON inválido: erro explícito, sem layout de demonstração.
- Falha na exportação: mensagem nos widgets afetados; jobs continuam independentes.
- Falha em um widget: mensagem e opção de tentar novamente no próprio bloco.
- Busca sem resultados: mensagem de lista vazia, distinta de falha de acesso.
- Falha ao verificar permissões: controles de gravação permanecem indisponíveis.
- Preview ausente ou com erro: mensagem real, sem vídeo, áudio ou imagem de amostra.
- `automations` continua aceito como tipo legado para atalhos; `shortcuts` é um alias.
  Nenhum pipeline é simulado ou iniciado. Um item sem destino indica link não configurado.

As funções antigas de criação/movimentação de jobs com IDs fixos e de execução
simulada de automações foram removidas. Jobs continuam disponíveis para consulta
e abertura de sua pasta no Contents.

## Verificação local

Os cenários de integração ficam em `tests/homecms.test.cjs`. As respostas de teste
são interceptadas apenas pelo navegador de testes; não são carregadas pela aplicação
nem acessam o Jamworks real.

Com Playwright e Chromium disponíveis:

```sh
node tests/homecms.test.cjs
```

Se necessário, `PLAYWRIGHT_MODULE` aponta para uma instalação existente de
Playwright e `BROWSER_EXECUTABLE` para um Chromium já instalado.

Antes de usar em produção, validar com uma sessão real os dados retornados,
as ações permitidas e o escopo do endpoint de busca.

## Limite visual e paginação

A busca agora mostra 12 resultados por página e limita a área de resultados a
480 pixels de altura, com rolagem interna. Configure `page_size` (1–50) e
`max_height` (240–1000 pixels) na linha do widget ou no layout do Enabler.
A paginação é local sobre os resultados recebidos; ordenar por data ordena esse
conjunto antes de dividi-lo em páginas. Uma nova busca retorna à primeira página.
Consulte JOBS.md para as opções equivalentes dos jobs e os filtros por ação/status.
