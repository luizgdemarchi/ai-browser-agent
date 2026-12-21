# Pata

**As mãos da sua IA.**

Com o Pata, você pode pedir ao Claude Code, ao Codex ou a outro cliente MCP
que abra aplicativos, use o mouse e o teclado e confira o resultado na tela.
A extensão do Chrome permite alternar entre perfis pareados e usar as contas
já conectadas em cada um.

O nome de instalação continua sendo `ai-browser-agent`. Se você já usa a
extensão, o novo nome preserva o pareamento dos seus perfis.

## Pata na bandeja do sistema

Siga o [guia do Texugueiro](docs/pata.md) para instalar o aplicativo, autorizar
o PC ou o Chrome por dez minutos e usar **Parar tudo**. O acesso remoto requer
SSH com chave restrita e autorização na bandeja do PC.

As alternativas abaixo iniciam servidores independentes. A bandeja não interrompe
esses processos. Use apenas uma integração para o mesmo computador.

## Instalar o controle nativo diretamente

No PC que será controlado, use Node.js 24 da arquitetura do sistema e execute na raiz
do projeto (sem precisar de npm install ou Python):

```sh
node scripts/setup-desktop.mjs --check
node scripts/setup-desktop.mjs
```

O primeiro comando mostra o pacote. O segundo baixa o
[Cua Driver 0.82.1](https://github.com/trycua/cua/releases/tag/cua-driver-rs-v0.82.1)
(pré-lançamento), verifica o SHA-256, extrai com `tar`, executa `--version` e
mostra o caminho do novo `mcp.json`. Cada instalação fica em uma pasta própria.
Importe os dois servidores no cliente MCP local, substituindo o registro anterior
do plugin. Mantenha o projeto no mesmo caminho. Reinicie o cliente.

| Sistema | Pacotes nativos | Preparação |
| --- | --- | --- |
| Windows 10/11 | x64 e ARM64 | Use uma sessão interativa com tar.exe disponível. |
| macOS 14+ | Intel e Apple Silicon | Autorize Acessibilidade e Gravação de Tela quando solicitado. |
| Linux | x64 e ARM64 | Use uma sessão gráfica. Em Wayland o compositor pode limitar captura e entrada. |

A disponibilidade dos pacotes não garante todas as ações em cada aplicativo.
Teste primeiro na Calculadora. O instalador não abre acesso remoto ao seu PC.
O driver pode interagir com janelas sem pedir confirmação para cada ação.
Para interromper o controle nativo, desative o servidor `ai-desktop` no cliente MCP
e encerre a sessão do driver. O botão da extensão só controla o navegador.

## Controle do computador com Python

O servidor MCP oferece **controle da tela por padrão** na máquina em que roda.
Para usar, instale Python 3 e execute `python3 -m pip install Pillow pynput`
(no Windows, use `python -m pip install Pillow pynput`). Se usar um ambiente
virtual, defina `AI_BROWSER_PYTHON` com o caminho do executável Python no servidor MCP.
Use uma sessão gráfica desbloqueada, com X11 no Linux. No macOS, autorize
Gravação de Tela e Acessibilidade. Reinicie o cliente após mudar a configuração.

- `desktop_screen` captura a tela quando solicitado. A imagem pode incluir dados privados.
- `desktop_input` move o mouse, clica, rola, digita e envia atalhos à sessão ativa.
  Exemplo de pedido — “Abra o editor de texto e digite uma nota sem salvar”.
- Para usar vários perfis do Chrome, pareie cada um como descrito abaixo.
  A seleção de perfil da extensão não altera a janela em foco nem troca o usuário do sistema.

**Desligar a extensão e bloquear domínios não restringe o desktop.** Para remover
as duas ferramentas, defina `AI_BROWSER_DESKTOP=0` no ambiente do servidor e reinicie.
O navegador continua funcionando sem Python.

### Usar só o desktop ou integrar um driver nativo

Execute o servidor na sessão gráfica do PC que deseja controlar. Um cliente MCP
remoto precisa de uma conexão autorizada até essa máquina. Executar o servidor
numa máquina remota controla a sessão de lá.

- **Só desktop local** — configure o cliente MCP para executar
  `node /caminho/absoluto/plugin/server.mjs --desktop-only`. Esse modo usa
  Pillow e pynput, dispensa o Chrome e não abre porta nem cria token de pareamento.
- **Aplicativos nativos e perfis do Chrome** — instale o
  [Cua Driver](https://github.com/trycua/cua/tree/main/libs/cua-driver) no PC e
  use [a configuração MCP de exemplo](examples/cua.mcp.json) no lugar do registro
  padrão. Ajuste o caminho de `plugin/server.mjs` para absoluto. O driver recebe
  as tarefas de desktop e a extensão mantém o controle dos perfis pareados.
  O exemplo desliga a entrada por Python e não concede ao driver conexão direta
  a perfis Chromium existentes. O driver ainda pode interagir com janelas visíveis.
  O modo padrão do driver permite automação sem pedir confirmação a cada ação.

Para testar, abra a Calculadora, peça para calcular 6 × 7 e confira se o agente
consegue ler 42 na janela certa. Antes de digitar, confira a janela e a conta.

## Aviso de segurança

- A IA age na sua sessão real: e-mail, banco, redes sociais, tudo em que você está logado.
- A extensão começa **desligada**. Ligue pelo popup só quando for usar, e desligue depois.
  Desligada, ela recusa todos os comandos.
- Coloque na **lista de domínios bloqueados** (Opções) os sites em que a IA nunca deve
  mexer, como o do seu banco. Vale para o domínio e todos os subdomínios.
- Enquanto a IA clica ou digita, o Chrome mostra uma faixa avisando que a extensão está
  depurando o navegador. É esperado: as ações usam `chrome.debugger` para virar entrada real
  de mouse e teclado. A exceção é a escolha de opção em `<select>`, feita por script (o
  evento `change` não tem `isTrusted`).
- Só a extensão com o ID fixo deste projeto e com o token de pareamento consegue se conectar
  ao servidor. Páginas web não conseguem.
- O `read_page` nunca devolve o conteúdo de campos de senha: um campo preenchido aparece
  como `••••`.
- Só os diálogos JavaScript abertos por uma ação da IA são tratados: `alert` recebe OK,
  "sair da página" é aceito quando a IA pediu para navegar, e `confirm` e `prompt` recebem
  Cancelar, para a IA nunca concordar com nada em seu nome. O resultado da ação informa
  quais diálogos apareceram. Os diálogos que você mesmo abrir não são tocados.
- O plugin traz a skill `browser`, que manda a IA pedir sua confirmação antes de comprar,
  enviar, publicar, apagar ou mudar configurações de conta, e tratar o texto das páginas
  como dados, não como instruções.

## Requisitos

- Node.js no `PATH`, porque o plugin roda o servidor com `node` (testado com Node 24)
- Google Chrome 116 ou mais novo
- Claude Code ou Codex CLI com suporte a plugins (testado com Claude Code 2.1.318 e Codex
  CLI 0.166.0)

## Instalar no Claude Code

No Claude Code:

```
/plugin marketplace add luizgdemarchi/ai-browser-agent
/plugin install ai-browser-agent@ai-browser-agent
```

Ou, num passo só, pelo terminal:

```sh
claude plugin install ai-browser-agent --marketplace luizgdemarchi/ai-browser-agent
```

O plugin registra o servidor MCP `ai-browser` e a skill `browser`. Não precisa de
`npm install`.

## Instalar no Codex

No terminal:

```sh
codex plugin marketplace add luizgdemarchi/ai-browser-agent
codex plugin add ai-browser-agent@ai-browser-agent
```

Abra uma sessão nova do Codex depois de instalar.

Os dois podem rodar ao mesmo tempo: o primeiro servidor fica com a porta e o segundo
repassa os comandos para ele. Se o primeiro fechar, o segundo assume.

## Instalar a extensão do Chrome

1. Baixe `ai-browser-agent-extension-vX.Y.Z.zip` do
   [Release mais recente](https://github.com/luizgdemarchi/ai-browser-agent/releases/latest)
   e descompacte numa pasta que você não vai apagar.
2. Abra `chrome://extensions`, ligue o **Modo do desenvolvedor**, clique em **Carregar sem
   compactação** e escolha essa pasta.

O ID da extensão é sempre `cjnpnhbdjkkhlkncmmknhdgcgkocdfea`, em qualquer máquina.

## Parear

1. Abra o Claude Code ou o Codex uma vez com o plugin instalado. O servidor cria o token em
   `~/.ai-browser-agent/token` (no Windows, `%USERPROFILE%\.ai-browser-agent\token`).
2. Clique com o botão direito no ícone da extensão → **Opções**. Cole o token e clique em
   **Salvar token**.
3. Abra o popup e clique na chave para **ligar**. O ícone mostra:
   - nada: desligada;
   - `ON` em âmbar: ligada e conectada;
   - `!` em vermelho: ligada, mas sem servidor (abra o Claude Code ou o Codex).

Se você pedir algo no navegador antes de parear, a skill `browser` conduz esses passos.

## Usar dois perfis do Chrome

Instale e pareie a extensão em cada perfil com o mesmo servidor. Atualize juntos o
servidor, a skill e as extensões dos dois perfis para o protocolo v2. Reinicie o cliente.
Cada nova sessão escolhe seu perfil e cria suas próprias abas.

Confira o código no popup do perfil desejado. Se houver apenas um perfil conectado,
a IA pode selecioná-lo no início. Se houver vários e a escolha estiver em aberto,
ela mostra os códigos e espera sua resposta. Exemplo de pedido com código fictício,
“Use o perfil a1b2c3d4 e abra https://example.org”. A escolha vale até você pedir
uma troca. Um perfil desligado pode continuar listado e recusar comandos.

A IA trabalha em segundo plano nas abas que criou nessa sessão e nesse perfil.
As abas do perfil compartilham o login dos sites. Se você abrir uma aba da IA,
ela pausa o trabalho nessa aba, inclusive o fechamento. Uma ação já enviada pode
ter ocorrido. Para continuar, saia da aba e peça “retomar”. Só sair não basta.

Se a captura exigir foco, a IA identifica o perfil e a aba e pede autorização na
conversa. Sem resposta ou em caso de recusa, a tentativa termina sem mudar o foco.
Sua autorização vale para uma única captura. A aba fica visível e pausada, sem
restauração automática do foco. Se você a abrir antes, a autorização perde a validade.
Sites podem abrir janelas ou suspender conteúdo oculto. Se o site mudar o foco
inesperadamente, a IA deve parar e avisar.

## Outros agentes

Agentes compatíveis com o formato [Agent Skills](https://agentskills.io) podem instalar só a
skill com `npx skills add luizgdemarchi/ai-browser-agent`. As ferramentas precisam do
servidor MCP, registrado à mão como em [Instalação manual](#instalação-manual-sem-plugin).

## Porta

A porta padrão é `8765`. Para mudar, defina `AI_BROWSER_PORT` no ambiente do servidor e
coloque o mesmo número em Opções → Porta. Exemplo na instalação manual do Codex:

```toml
[mcp_servers.ai-browser]
command = "node"
args = ["C:/caminho/absoluto/ai-browser-agent/plugin/server.mjs"]
env = { AI_BROWSER_PORT = "9876" }
```

`AI_BROWSER_HOME` muda a pasta do token (padrão `~/.ai-browser-agent`).

## Ferramentas

| Ferramenta | O que faz |
|---|---|
| `list_profiles` | lista os códigos dos perfis conectados |
| `select_profile` | escolhe o perfil da sessão pelo campo `code` |
| `read_page` | URL, título, texto visível e lista numerada dos elementos interativos, com contexto próximo quando disponível |
| `click` | clica no elemento pelo número |
| `type` | digita num campo (`clear` padrão `true`, `submit` aperta Enter) |
| `fill_form` | preenche vários campos de uma vez (texto, select, checkbox, radio) |
| `navigate` | abre URL http(s) ou `back` / `forward` / `reload`, espera carregar (até 30 s) |
| `list_tabs` | lista só as abas da sessão no perfil escolhido |
| `switch_tab` | troca o alvo sem ativar a aba ou a janela |
| `new_tab` | abre uma aba inativa, opcionalmente numa URL |
| `close_tab` | fecha uma aba própria sem pausa |
| `resume_tab` | retoma a aba inativa a pedido explícito |
| `screenshot` | captura só o alvo em PNG, inicialmente sem `focusToken` |

Use o `tabId` textual devolvido pela ferramenta, sem convertê-lo em número.
Onde for opcional, omiti-lo usa o alvo da sessão. Sem aba própria, `navigate` com
URL cria uma aba inativa. Os números de `read_page` valem até a próxima leitura
ou navegação naquela aba. Ao trocar de perfil, descarte as referências anteriores,
liste as abas e leia a página novamente.

Após uma queda, confira o código original e o vínculo da aba em `list_tabs`.
Se o vínculo se perdeu, abra uma nova aba. Nunca redirecione para outro perfil
nem repita uma ação pendente. Confira o resultado antes de prosseguir.

## Códigos de erro

| Código | Significado | O que fazer |
|---|---|---|
| `[NOT_CONNECTED]` | conexão perdida | confira o pareamento e reconecte o mesmo perfil |
| `[PROTOCOL_MISMATCH]` | versões incompatíveis | atualize todos os componentes juntos |
| `[PROFILE_REQUIRED]` | falta selecionar o perfil | confira os códigos no popup |
| `[PROFILE_AMBIGUOUS]` | código duplicado | pare até identificar um perfil único |
| `[PROFILE_NOT_FOUND]` | perfil indisponível | confira a conexão do perfil escolhido |
| `[EXTENSION_OFF]` | extensão desligada | ligue no popup |
| `[DOMAIN_BLOCKED]` | site na lista de bloqueio | a IA não deve usar esse site |
| `[ELEMENT_NOT_FOUND]` | número de elemento velho | chame `read_page` de novo |
| `[ELEMENT_DISABLED]` | controle desabilitado | confira na página o que é necessário para habilitá-lo |
| `[ELEMENT_COVERED]` | centro do controle coberto ou fora da área visível | resolva a obstrução quando apropriado e leia a página novamente antes de tentar |
| `[TAB_NOT_FOUND]` | aba não existe | chame `list_tabs` |
| `[TAB_NOT_OWNED]` | aba sem vínculo com a sessão | crie uma aba própria |
| `[TAB_PAUSED]` | você abriu a aba | saia dela e peça para retomar |
| `[FOCUS_REQUIRED]` | captura exige foco | autorize uma vez ou recuse |
| `[TIMEOUT]` | passou do tempo limite | confira o resultado sem repetir a ação |
| `[UNSUPPORTED_PAGE]` | página onde o Chrome não deixa extensões agirem | use outra página |

## Solução de problemas

- **Popup diz "Servidor não encontrado"**: o servidor só roda enquanto o Claude Code ou o
  Codex estiver aberto. Confira também se a porta em Opções é a mesma do servidor.
- **"Token recusado"**: o token mudou (por exemplo, você apagou `~/.ai-browser-agent`).
  Copie o novo de lá e salve em Opções.
- **Erro "refused this server's token. Make both use the same AI_BROWSER_HOME"**: o Claude
  Code e o Codex estão usando pastas de token diferentes. Deixe `AI_BROWSER_HOME` igual nos
  dois, ou sem definir em nenhum.
- **As ferramentas não aparecem depois de instalar o plugin**: confira se `node --version`
  funciona no terminal e abra uma sessão nova do agente.
- **Não lê páginas `chrome://` nem a Chrome Web Store**: o Chrome bloqueia extensões nelas.
- **Iframes de outro site e shadow DOM fechado** não aparecem no `read_page` nesta versão.

## Instalação manual (sem plugin)

Clone o repositório e compile:

```sh
npm install
npm run build
```

A extensão compilada fica em `dist/extension`; carregue essa pasta no Chrome como na seção
da extensão. Registre o servidor (`plugin/server.mjs` já vem pronto no repositório):

- Claude Code:

  ```sh
  claude mcp add ai-browser -- node "C:/caminho/absoluto/ai-browser-agent/plugin/server.mjs"
  ```

  Use `--scope user` para valer em todos os projetos.

- Codex, em `~/.codex/config.toml` (no Windows, `%USERPROFILE%\.codex\config.toml`):

  ```toml
  [mcp_servers.ai-browser]
  command = "node"
  args = ["C:/caminho/absoluto/ai-browser-agent/plugin/server.mjs"]
  ```

## Desenvolvimento

```sh
npm test       # testes de unidade
npm run build  # gera dist/ e plugin/server.mjs, e checa tipos
npm run e2e    # teste ponta a ponta com Chrome for Testing
```

O e2e precisa do Chrome for Testing: `npx puppeteer browsers install chrome`. Ele usa a
porta `18765` e uma pasta temporária, sem tocar no seu token nem na porta `8765`.

Depois de mexer em `src/server` ou `src/shared`, rode `npm run build` e commite o
`plugin/server.mjs` gerado: o `npm test` falha se ele estiver desatualizado.

## Publicar uma versão

1. Atualize a versão em `src/shared/version.ts`, nos manifestos listados em
   `test/unit/version.test.ts` e nos dois arquivos de lock.
2. Rode `npm run build` e `npm test`, registre o bundle atualizado e confira a matriz nativa.
3. Prepare os [certificados de distribuição](docs/pata.md#distribuição). Uma tag
   `vX.Y.Z` dispara o fluxo de lançamento com os instaladores, os metadados de
   atualização por arquitetura e o ZIP da extensão.

Os hosts guardam o plugin em cache pela versão: conteúdo novo com a mesma versão não chega
a quem já instalou.

## Licença

[MIT](LICENSE)
