# Dois perfis do Chrome em segundo plano

Ciclo 2026-12-14-perfis-chrome · trilha completa · base d019e15 · review inicial 9 · editorial 6

## Problema e objetivo

A segunda conexão substitui a primeira. Ações sem destino podem atingir a aba em uso e algumas operações ativam outra janela. Permitir trabalhar em dois perfis do mesmo Chrome no Windows, com sessões já autenticadas, enquanto o usuário navega.

## Requisitos

1. Listar os dois perfis conectados com códigos locais distintos, estáveis após reconexão e visíveis no popup correspondente. Não exigir e-mail. Com dois perfis e sem escolha clara, a skill pergunta antes de agir. Com um só, pode selecioná-lo no início.
2. Cada sessão MCP mantém sua escolha até troca explícita. Comandos em andamento preservam o destino original. Seleção de outro perfil nunca transfere referências de abas ou elementos. Se o destino cair ou houver identidade ambígua, interromper sem redirecionar nem repetir ações. A outra conexão continua funcionando.
3. Usar somente abas criadas pela sessão no perfil escolhido. Sem aba própria, navegar cria uma inativa e outras ações que exigem aba informam como começar. Listar, selecionar, ler, capturar, alterar e fechar só abas próprias. Rejeitar IDs externos mesmo explícitos. Perda de vínculo exige nova aba.
4. Abrir, trocar o alvo, navegar na mesma aba, ler, clicar, preencher e fechar sem ativar aba ou janela, inclusive temporariamente. Trocar entre abas pessoais não muda o alvo. Preservar sessão do site, bloqueios de domínio, autenticação da extensão e confirmações existentes.
5. Se o usuário ativar uma aba da IA, pausar a automação daquela aba. Bloquear novos comandos de conteúdo e fechamento, inclusive os enfileirados, mesmo se ele sair. Retomar apenas a pedido explícito e com a aba inativa. Informar se uma ação já despachada puder ter ocorrido.
6. Capturar só o alvo em segundo plano ou informar a limitação. Quando depender de foco, explicar operação e destino e pedir autorização na conversa antes de ativar. Autorização vale uma vez para a operação indicada. Recusa mantém o foco e encerra a tentativa. Nunca capturar a aba pessoal como alternativa.

## Critérios executáveis

Testes a incluir neste ciclo. Falha ou ausência de cenário obrigatório impede o aceite.

- A. `npm.cmd run build` termina com código zero. `npm.cmd test` passa incluindo roteamento direto e via relay, duas sessões concorrentes, IDs numéricos iguais entre perfis, troca durante comando, destino ausente, bloqueio de domínio, reconexão e vínculo perdido. Nenhuma ação cruzada.
- B. `npm.cmd run e2e` no Windows com dois perfis de teste do mesmo Chrome, extensão em ambos e contas simuladas distintas no mesmo site local. Validar códigos do popup contra a lista, seleção e operações simultâneas de R3 e R4 com marcadores exclusivos. Desconectar e reconectar um perfil sem afetar o outro. Verificar marcadores e códigos após reconexão.
- C. Na mesma suíte registrar ativações de abas e foco de janelas durante as ações, inclusive captura bem-sucedida ou indisponível e falha forçada. Zero mudanças provocadas pela IA sem autorização. Alternar manualmente por automação de teste entre abas pessoais e conferir alvo, URL e campo pessoal intactos. Forçar tentativa de operar em aba pessoal e exigir rejeição.
- D. Na mesma suíte ativar aba da IA com ação pendente na fila. Conferir ausência de novos efeitos nela até liberação explícita após sair e continuidade da outra sessão. Em testes unitários simular recusa e autorização pontual de foco, rejeitando reúso ou troca de alvo.

## Conferência por leitura

Skill e README explicam escolha, pausa, retomada, recusa e limites de foco. Conferir mensagens e popup com design.md.

## Não objetivos e fora de escopo

Sem janela dedicada, migração de logins, controle de abas pessoais, suporte adicional a outros navegadores, instalação de software externo ou publicação. Preservar as mudanças locais de 2026-11-10-leitura-confiavel, ainda sem validação final registrada.

## Riscos

Sites podem abrir janelas, disparar diálogos ou suspender conteúdo oculto. O compromisso cobre ações da extensão. Interromper ao detectar perda de foco inesperada causada pelo fluxo do site e reportar. Ações já enviadas não podem ser desfeitas pela pausa. Abas do mesmo perfil compartilham a sessão do site.

## Reuso avaliado

- [MCP Browser Extension](https://github.com/Mehmoodqureshi/mcp-browser-extension) documenta Windows. O [servidor](https://github.com/Mehmoodqureshi/mcp-browser-extension/blob/main/src/bridge/server.ts) separa conexões por perfil e o [executor](https://github.com/Mehmoodqureshi/mcp-browser-extension/blob/main/extension/src/sw/executor.ts) acompanha abas próprias. A captura alternativa ativa a aba e a leitura inicial pode alcançar a aba pessoal.
- [Browser Hands](https://github.com/214140846/browser-hands) descreve isolamento por sessão e seleção de perfil. Não validado neste Windows.
- Preferir adaptar a ponte e a extensão existentes. No plano comparar trechos reutilizáveis e testes antes de escrever equivalentes, preservando licenças e evitando carregar outro servidor. Análise estática, sem instalar nem executar esses projetos.

## Decisões após teste de leitura

O leitor independente identificou o escopo, as exclusões e a verificação de A a D. Foram esclarecidos dois pontos.

- Ativação autorizada permite somente a operação combinada e deixa a aba pausada. Não restaurar o foco automaticamente, pois o usuário pode já ter mudado de aba. Avisar antes da autorização que a aba ficará visível. Se a aba for ativada pelo usuário antes da operação, cancelar a autorização e pausar.
- Em B, o próprio teste inspeciona os marcadores anteriores à reconexão. A IA só volta a usar uma aba se o vínculo com a sessão e o perfil continuar comprovado. Caso contrário, validar a nova operação em aba nova.