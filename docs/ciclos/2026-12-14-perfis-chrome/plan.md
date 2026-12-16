# Dois perfis do Chrome em segundo plano

Ciclo 2026-12-14-perfis-chrome · spec.md e design.md aprovados · base d019e15 · TypeScript, Manifest V3, MCP, WebSocket, Vitest e Puppeteer.

## Decisões fechadas

Preservar as alterações locais do ciclo anterior identificadas na retomada, inclusive no leitor, protocolo e testes. Regenerar plugin/server.mjs apenas pelo build. Sem dependências, permissões novas, instalação nos perfis reais ou publicação.

Reusar a ponte autenticada, relay, leitor, CDP e fixtures locais. Do [servidor de referência](https://github.com/Mehmoodqureshi/mcp-browser-extension/blob/main/src/bridge/server.ts#L207) aproveitar a separação de conexões e das [ferramentas](https://github.com/Mehmoodqureshi/mcp-browser-extension/blob/main/src/mcp/tools.ts#L866) a abertura inativa. Não copiar módulos nem testes que dependem de outro protocolo, perfil padrão ou acesso à aba pessoal. As provas locais precisam incluir relay e pausa. Browser Hands orienta o isolamento por sessão sem exigir grupos visuais.

Usar um identificador público de aba opaco por sessão e perfil, distinto do número nativo. Mapear apenas dentro da extensão. Invalidar referências de elementos na troca de perfil e exigir nova leitura. Não transferir sessão após reinício do cliente. Para foco, a skill obtém o consentimento na conversa e só então repassa a autorização pontual. A extensão verifica destino e uso único, sem interpretar a conversa.

## Ondas e verificação

Ondas em ordem, com execução serial permitida.

1. T01
2. T02 e T03
3. T04 e T05
4. T06 e T08
5. T07
6. T09

Solicitar exclusivamente gpt-6.3-astra para executores, amostras e revisores. Variar apenas o esforço. Revisores independentes com esforço médio, 15 chamadas, 15 linhas e 2–4 min por revisão. Cada onda termina após suas revisões. T02 a T07 e T09 mantêm juntos o teste e a alteração coordenada do mesmo fluxo para evitar versões intermediárias incompatíveis. Risco alto em T01 a T07 e T09 por isolamento e dados. Revisão independente por tarefa de risco alto. T08 tem esforço médio e avaliação comportamental. Salvar logs completos em .stilo/logs/ e mostrar só resultado decisivo.

Para cada cenário de T01 a T08, executar os passos abaixo separadamente, repetindo por comportamento. Antes de editar a skill em T08, registrar três amostras cegas por cenário sem a skill em cópia sintética, fixar entradas e critérios por hash, repetir com a skill e comparar por leitor independente. Exigir escolha sem adivinhação, pausa até pedido e nenhuma ativação sem consentimento. Registrar limitações do ambiente.

### Tarefa T01 — Contrato de isolamento
ID: T01
Especialista: TypeScript
Files:
- Modify: src/shared/protocol.ts
- Modify: test/unit/protocol.test.ts
Depends-on: nenhum
Resources: nenhum
Nível: forte
Esforço: alto
Orçamento: 40 chamadas, 25 linhas
Risco: alto
Tempo: 8–15 min

1. Exigir versão comum, identidade local, sessão MCP, lista e seleção de perfis, retomada e erros para ambiguidade, pausa, foco e aba externa.
2. Rodar `npm.cmd test -- protocol` e confirmar falha específica da expectativa nova.
3. Definir mensagens e códigos. Recusar pares antigos sem isolamento com orientação para atualizar ambas as pontas.
4. Repetir `npm.cmd test -- protocol` e exigir todos os casos verdes.

### Tarefa T02 — Roteamento direto e relay
ID: T02
Especialista: WebSocket
Files:
- Modify: src/server/bridge.ts
- Modify: src/server/index.ts
- Modify: test/unit/bridge.test.ts
Depends-on: T01
Resources: nenhum
Nível: forte
Esforço: alto
Orçamento: 40 chamadas, 25 linhas
Risco: alto
Tempo: 15–30 min

1. Simular dois perfis com IDs de aba iguais, dois clientes, resposta de socket incorreto, queda, colisão de código, reconexão e promoção do relay.
2. Rodar `npm.cmd test -- bridge` e confirmar falha específica da expectativa nova.
3. Associar cada conexão autenticada a uma identidade. Separar pendências por socket e comando, encaminhar sessão e perfil pelo relay e invalidar só o destino desconectado. Rejeitar duplicidade simultânea sem expor o token.
4. Repetir `npm.cmd test -- bridge` e exigir todos os casos verdes.

### Tarefa T03 — Identidade e popup
ID: T03
Especialista: Extensão
Files:
- Modify: src/extension/state.ts
- Modify: src/extension/offscreen.ts
- Modify: src/extension/background.ts
- Modify: src/extension/popup.html
- Modify: src/extension/popup.ts
- Create: test/unit/profile.test.ts
Depends-on: T01
Resources: nenhum
Nível: forte
Esforço: alto
Orçamento: 40 chamadas, 25 linhas
Risco: alto
Tempo: 15–30 min

1. Simular reinício e duas instalações, conferir identidade estável, apresentação do código, estados de conexão e contador de pausas.
2. Rodar `npm.cmd test -- profile` e confirmar falha específica da expectativa nova.
3. Gerar uma vez no worker UUID local e código de oito caracteres derivado dele. Guardar em storage.local separado das configurações. Enviar no hello e exibir no popup conforme design.md. Propagar contexto até o executor.
4. Repetir `npm.cmd test -- profile` e exigir todos os casos verdes.

### Tarefa T04 — Sessão e ferramentas
ID: T04
Especialista: MCP
Files:
- Modify: src/server/tools.ts
- Modify: src/server/bridge.ts
- Modify: src/server/index.ts
- Modify: test/unit/tools.test.ts
- Modify: test/unit/bridge.test.ts
Depends-on: T02
Resources: nenhum
Nível: forte
Esforço: alto
Orçamento: 40 chamadas, 25 linhas
Risco: alto
Tempo: 15–30 min

1. Exigir escolha com dois perfis, seleção automática com um, destino fixo mesmo após queda e troca durante requisição. Testar seleção simultânea em dois clientes.
2. Rodar `npm.cmd test -- tools bridge` e confirmar falha específica da expectativa nova.
3. Criar list_profiles e select_profile por código. Fixar identidade completa por sessão stdio, inclusive após promoção. Capturar destino antes do envio. Registrar resume_tab e parâmetros da captura.
4. Repetir `npm.cmd test -- tools bridge` e exigir todos os casos verdes.

### Tarefa T05 — Propriedade e pausa
ID: T05
Especialista: Extensão
Files:
- Create: src/extension/ownership.ts
- Modify: src/extension/background.ts
- Modify: src/extension/state.ts
- Create: test/unit/ownership.test.ts
Depends-on: T03
Resources: nenhum
Nível: forte
Esforço: alto
Orçamento: 40 chamadas, 25 linhas
Risco: alto
Tempo: 15–30 min

1. Testar ativação seguida de saída, fila pendente, remoção, substituição, reinício, perda de vínculo e retomada enquanto ativa.
2. Rodar `npm.cmd test -- ownership` e confirmar falha específica da expectativa nova.
3. Manter em storage.session proprietário, alvo, pausa e geração por aba. Serializar por sessão, invalidar comandos anteriores à pausa, observar ativações desde a inicialização e revalidar estado real. Persistir contagem. Falhar fechado se faltar prova.
4. Repetir `npm.cmd test -- ownership` e exigir todos os casos verdes.

### Tarefa T06 — Operações em segundo plano
ID: T06
Especialista: Chrome e CDP
Files:
- Modify: src/extension/actions.ts
- Modify: src/extension/background.ts
- Modify: src/extension/cdp.ts
- Modify: src/extension/ownership.ts
- Create: test/unit/background.test.ts
Depends-on: T04, T05
Resources: nenhum
Nível: forte
Esforço: alto
Orçamento: 40 chamadas, 25 linhas
Risco: alto
Tempo: 15–30 min

1. Cobrir R3 a R5 com APIs simuladas. Rejeitar aba pessoal e troca de sessão. Testar ativação entre campos, popups do site e clique durante pausa.
2. Rodar `npm.cmd test -- background ownership` e confirmar falha específica da expectativa nova.
3. Resolver somente alvos próprios, criar com active false em janela normal existente, selecionar logicamente, filtrar a lista. Conferir autorização antes de cada efeito, inclusive teclado, diálogos e fechamento. Interromper ao detectar janela ou aba inesperada aberta pelo site e informar efeitos possivelmente enviados.
4. Repetir `npm.cmd test -- background ownership` e exigir todos os casos verdes.

### Tarefa T07 — Captura e consentimento
ID: T07
Especialista: CDP
Files:
- Modify: src/extension/actions.ts
- Modify: src/extension/cdp.ts
- Modify: src/extension/ownership.ts
- Modify: src/server/tools.ts
- Modify: test/unit/background.test.ts
- Modify: test/unit/tools.test.ts
Depends-on: T06
Resources: nenhum
Nível: forte
Esforço: alto
Orçamento: 40 chamadas, 25 linhas
Risco: alto
Tempo: 15–30 min

1. Simular captura oculta, falha, recusa, repetição, ativação pelo usuário e autorização para destino diferente.
2. Rodar `npm.cmd test -- background tools` e confirmar falha específica da expectativa nova.
3. Limitar espera de Page.captureScreenshot. Na indisponibilidade devolver pedido de foco de uso único vinculado a sessão, perfil, aba, documento e operação. Consumir antes de ativar só após confirmação na conversa. Invalidar em mudança de contexto. Deixar pausada sem restaurar foco. Nunca usar captureVisibleTab.
4. Repetir `npm.cmd test -- background tools` e exigir todos os casos verdes.

### Tarefa T08 — Instruções e compatibilidade
ID: T08
Especialista: Skill
Files:
- Modify: skills/browser/SKILL.md
- Modify: README.md
- Modify: test/unit/skill.test.ts
Depends-on: T04
Resources: nenhum
Nível: médio
Esforço: médio
Orçamento: 20 chamadas, 15 linhas
Risco: normal
Tempo: 4–8 min

1. Exigir novas ferramentas e erros e remover orientação para operar na aba pessoal. Avaliar pressa com dois perfis, pausa e captura sem resposta.
2. Rodar `npm.cmd test -- skill` e confirmar falha específica da expectativa nova.
3. Atualizar a fonte única da skill e README com seleção, limites, retomada, foco, atualização conjunta e reconexão sem repetição. Validar exemplos e preservar as regras de segurança.
4. Repetir `npm.cmd test -- skill` e exigir todos os casos verdes.

### Tarefa T09 — Integração em dois perfis
ID: T09
Especialista: Chrome no Windows
Files:
- Modify: test/e2e/run.mjs
- Create: test/e2e/profiles.mjs
- Modify: test/e2e/fixtures/form.html
- Modify: plugin/server.mjs
Depends-on: T07, T08
Resources: dir:dist, profile:chrome-teste-a, profile:chrome-teste-b
Nível: forte
Esforço: alto
Orçamento: 40 chamadas, 25 linhas
Risco: alto
Tempo: 15–30 min

1. Preparar dois diretórios temporários do mesmo Chrome, extensão e clientes MCP distintos. Usar cookies sintéticos e marcadores no mesmo site local. Instrumentar eventos de foco e ativação antes das ações.
2. Rodar `npm.cmd run e2e` com teste de controle que injeta uma ativação indevida. Exigir detecção pelo observador e remover a injeção.
3. Adaptar casos antigos com abas próprias e manter bloqueios, diálogos e formulários. Exercitar B, C e D, incluindo rejeição de IDs cruzados, pausa com fila, falha forçada de captura e reconexão. O teste lê os marcadores diretamente. Gerar o pacote pelo build.
4. Rodar `npm.cmd run build`, `npm.cmd test` e `npm.cmd run e2e`. Exigir código zero, pacote sincronizado, marcadores corretos, zero ativações indevidas e todos os cenários A a D executados sem saltos.

## Foco da revisão

R1 e R2 em T01 a T04 exigem conferir colisões, identidade depois de queda e correlação das respostas. R3 a R5 em T05 e T06 exigem procurar acesso por ID nativo, vazamento entre perfis e efeitos após pausa. R6 em T07 exige garantir que uma falha não ative janela. T08 deve orientar sem prometer controle de efeitos do site. Em T09 conferir os eventos intermediários, a cobertura dos testes antigos e a preservação do trabalho local.
