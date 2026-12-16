## Spec

- Ciclo `2026-11-10-leitura-confiavel`; trilha curta; base `d019e15`; review inicial `9`.
- Problema: texto e controles separados dificultam entender ações repetidas; clique coberto pode parecer bem-sucedido.
- Objetivo: dar contexto aos controles e recusar cliques em controles desabilitados ou cobertos.
- Preservar índices, proteção de senhas, permissões e fluxo MCP.
- Não incluir acessibilidade como leitor alternativo, esperas configuráveis, canvas, shadow DOM fechado ou iframes de outra origem.
- Critério: `npm test` cobre controles repetidos, alvo coberto/desabilitado e referências desatualizadas.
- Critério: `npm run e2e` prova no Chrome que alvo coberto não é acionado e alvo livre continua clicável.
- Critério: `npm run build` passa; documentação explica erros e recuperação.
- Fora de escopo: publicar, integrar branches ou comparar desempenho com projetos externos.

## Plano

1. Inspecionar leitor, ações e testes; registrar casos comparativos reproduzíveis.
2. Implementar contexto útil e validação de clique, com erros claros e cobertura unitária/e2e.
3. Atualizar skill e documentação; rodar build, testes e revisão do diff.

## Verificação em andamento

- Casos reproduzíveis: controles `Comprar` em itens de produtos diferentes; botão sob uma camada sobreposta e botão livre; controle desabilitado; elemento removido após a leitura.
- A checagem de tipos e 93 testes unitários passaram, incluindo a propagação dos erros de clique pela ponte principal e pelo relay e a verificação de obstrução sobre um iframe. O teste que compara o pacote gerado depende do build padrão.
- Neste ambiente, o esbuild recebe acesso negado ao ler um diretório ancestral durante o build padrão. Uma compilação temporária com resolução de arquivos pelo Node gerou os artefatos, mas o Chrome de teste não iniciou dentro do prazo de 30 segundos. Um teste isolado registrou falhas repetidas do processo gráfico, inclusive com GPU desativada. Portanto, o build padrão, a comparação do pacote e o teste e2e ainda precisam ser executados em um ambiente sem essas restrições.
