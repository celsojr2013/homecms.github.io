# Widget de jobs e listas compactas

O widget `jobs` lê uma única linha da aba `conteudo`, associada pelo `widget_id`
ao `id` do widget no layout do Enabler. Sem linha, usa as opções do próprio
widget no Enabler e, depois, os padrões abaixo. Células vazias não sobrescrevem
as opções do Enabler. A exportação da planilha é compartilhada por todos os widgets.

| Coluna | Padrão | Uso |
| --- | --- | --- |
| `widget_id` | obrigatório na planilha | Mesmo `id` do layout; não necessariamente `jobs`. |
| `page_size` | `6` para jobs; `12` para busca | Itens por página, inteiro de 1 a 50. |
| `max_height` | `480` | Altura máxima da área de resultados em pixels, inteiro de 240 a 1000. |
| `remove_view_only` | `TRUE` | Jobs: envia `filter[remove_view_only]=true`; FALSE consulta também os jobs de visualização. |
| `status_ids` | vazio | Jobs: IDs separados por vírgulas, por exemplo `30,31`. Usa `filter[status_id]`. |

Exemplo de linha para um widget cujo id seja `producao`:

```json
{
  "widget_id": "producao",
  "page_size": 6,
  "max_height": 480,
  "remove_view_only": true,
  "status_ids": "30,31"
}
```

Os IDs 30 e 31 são exemplos: use os status do fluxo desejado. No Google Sheets,
formate `status_ids` como texto simples para preservar a lista de IDs.
TRUE/FALSE em maiúsculas são aceitos. Para começar sem restringir etapas,
deixe `status_ids` vazio. Não é necessário alterar a planilha para ativar os padrões.
É possível ter vários widgets de jobs com filtros distintos.

## Consultas e apresentação

Jobs usam `/job` com `limit`, `offset`, `order=job_id`, `direction=DESC` e os filtros.
A ordem efetiva é a retornada pela API. O total vem de `total`; sem esse campo,
Próxima fica disponível quando a página está cheia, podendo levar a uma página
vazia. A lista cabe na altura configurada, com rolagem interna e navegação entre
páginas fora da área rolável. Se a API ignorar o limite e retornar itens demais,
o widget mostra erro em vez de apresentar paginação enganosa.

Os cartões aparecem assim que a listagem chega. Para os jobs da página, a home
consulta `/job/{job_id}` com no máximo quatro consultas simultâneas de detalhes
entre todos os widgets. O objeto `fields` tem preferência para título, cliente,
campanha, etapa e prazo. “Mais informações” reúne anunciante, agência, fluxo,
responsabilidade, solicitante e instruções quando disponíveis. IDs de entidades
não são apresentados como se fossem seus nomes. O prazo conserva o dia informado
pelo backend, sem deslocamento de fuso. “Entregáveis” abre a lista de entregáveis do job no webapp:
`/job/{jobs_application_id}/job/{job_id}/deliverables/{contents_application_id}/business/{business_application_id}`.

Configure os três IDs em `navigation` no Enabler, junto de `base_url` (endereço
do webapp). O ID Business deve corresponder à aplicação desse ambiente; não é
fixado no código. `jobs_base_url`, quando definido, tem prioridade para esse
atalho. Sem um dos três IDs válidos, o cartão não exibe o link de entregáveis.
O atalho já pode aparecer com a listagem inicial, sem depender de `job_folder_id`
ou da consulta de detalhes. Os parâmetros de URL `jobsApplicationId`,
`contentsApplicationId` e `businessApplicationId` podem sobrescrever os IDs do
Enabler, seguindo a mesma regra de navegação dos demais widgets.

Detalhes são reaproveitados na sessão (até 200 jobs), e uma nova carga da home
limpa o cache. Falhas individuais deixam o cartão visível com erro e botão para
repetir a consulta. Falhas da lista exibem erro com nova tentativa. Planilha
inválida não dispara uma consulta de jobs sem os filtros esperados.

O filtro de ação é aplicado pelo servidor e não substitui as permissões do
Jamworks. No teste real, esse filtro também retornou jobs encerrados; combine
`status_ids` com as etapas desejadas para uma pauta de pendências. Este widget consulta e abre materiais; não executa transições do fluxo.

## Busca

Busca aceita as mesmas colunas `page_size` e `max_height`, além das opções já
explicadas em BUSCA.md. A paginação ocorre sobre o array recebido do Contents,
sem consultas extras ao trocar de página. A ordenação é aplicada antes da divisão
em páginas. O total mostrado se refere aos resultados recebidos, sem presumir que
a API retornou todo o acervo. Nova busca volta à primeira página.
