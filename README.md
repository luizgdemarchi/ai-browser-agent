# pata-desktop

**As mãos da sua IA.**

O pata-desktop permite que o agente do Texugueiro veja a tela, use o mouse e o teclado e trabalhe nos aplicativos do computador. O controle do desktop dispensa a extensão do navegador.

**[Baixar pata-desktop](https://github.com/luizgdemarchi/pata-desktop/releases)** · [Parear o Texugueiro](docs/pareamento.md) · [Acesso remoto](docs/pata.md#usar-a-partir-de-outra-máquina)

[Confira a assinatura Sigstore](docs/pata.md#distribuição) antes de abrir um instalador comunitário. Windows e macOS podem exigir certificados nativos. Respeite os bloqueios do sistema. A migração da Beta 4 é manual. O plugin mantém o identificador `pata` e os pareamentos continuam em `~/.pata`.

## Primeiro teste no Windows

1. Feche o pata-desktop anterior pelo menu **Sair**. Baixe o instalador **x64** para Intel ou AMD, ou **arm64** para Windows ARM.
2. Abra o pata-desktop e siga o [pareamento inicial](docs/pareamento.md). Confira o código antes de confiar no plugin. A primeira conexão é recusada até você confirmar.
3. Abra outra conversa no Texugueiro e peça “Abra a Calculadora, faça 6 × 7 e leia o resultado”. Confira **42** na tela.
4. Use **Parar tudo** na bandeja ou **Ctrl+Shift+F12** quando o atalho estiver disponível. Para remover a confiança salva, escolha **Revogar acesso local**.

No pacote comunitário para Windows, o modo **Livre** libera o desktop local pareado até uma pausa e volta a liberá-lo ao abrir o aplicativo. Os canais SSH e de perfis do Chrome exigem autorização temporária separada. O pareamento identifica o plugin. Programas com os mesmos privilégios da sua conta podem executar o plugin ou ler sua chave.

A versão 0.4.0 e as anteriores precisam de uma última instalação manual. A partir da 0.4.1, use **Verificar atualizações → Baixar e instalar** na bandeja para atualizar a edição comunitária. O acesso pausa quando a oferta aparece, mesmo se escolher **Depois**. No Windows, confirme o instalador. No Linux, o AppImage precisa estar em uma pasta gravável. No macOS, escolha **Baixar e abrir** e arraste o aplicativo para Aplicativos.

No macOS e Linux, autorize o canal na bandeja por dez minutos após parear. O guia de instalação indica o pacote para cada plataforma. [Instalação e pareamento](docs/pareamento.md)

## Controles da versão 0.4.0

Escolha **Assistente** para pedir uma leitura da tela enquanto você opera o computador. No Windows, escolha **Protegido** para revisar cada captura e cada ação em um aplicativo autorizado. **Livre** permite controlar a sessão e liberar Chrome ou SSH. Nesse modo, o agente também pode [trabalhar em segundo plano](docs/pata.md#trabalhar-em-segundo-plano) em um aplicativo enquanto você usa outro. Trocar de modo pausa as conexões.

Na bandeja, **Máscaras de captura** cobre áreas fixas escolhidas por você. **Comandos locais → Estado do acesso** mostra se o desktop está liberado. O guia inclui instruções para testar uma máscara, recusar um clique e interromper uma sessão. [Modos, comandos e teste prático](docs/pata.md#modos-de-uso)

<details>
<summary>Opcional · Usar a extensão com vários perfis do Chrome</summary>

## Usar dois perfis do Chrome

Imagine que o Chrome já está conectado às contas pessoal e profissional. Para abrir uma página na conta profissional, pareie os dois perfis uma vez e escolha o código correspondente em cada conversa.

1. Com o pata-desktop em modo Livre, inicie uma conversa com o plugin e autorize **Perfis do Chrome**. Baixe **Pata-Chrome** nos [artefatos da integração contínua](https://github.com/luizgdemarchi/pata-desktop/actions/workflows/ci.yml) e extraia o ZIP em uma pasta permanente.
2. Em cada perfil do Chrome 116 ou superior, abra `chrome://extensions`, ative **Modo do desenvolvedor**, escolha **Carregar sem compactação** e selecione a pasta que contém `manifest.json`.
3. Abra **Opções** da extensão. Copie o conteúdo de `~/.ai-browser-agent/token` ou, no Windows, `%USERPROFILE%\.ai-browser-agent\token`. Cole no campo de token e clique em **Salvar token**. Use o mesmo token nos dois perfis e mantenha-o fora do chat.
4. Ligue a extensão em cada perfil. O indicador `ON` confirma a conexão. Anote o código mostrado no perfil profissional e substitua o exemplo abaixo.

> Liste os perfis conectados. Use o perfil a1b2c3d4, abra example.org em uma nova aba e me diga o título.

O código identifica o perfil, enquanto o token permite conectar a extensão ao servidor. Ao trocar de perfil, o agente deve listar as abas novamente. A escolha não troca o usuário do sistema nem muda a janela em foco.

Se você abrir uma aba do agente, o trabalho nela pausa. Para continuar, saia da aba e peça **“retome essa aba”**. Quando uma captura precisar de foco, a autorização vale para uma única captura e a aba fica visível.

</details>

## Permissões e histórico

- Em **Opções** da extensão, bloqueie os domínios que o agente deve evitar. O bloqueio inclui subdomínios. Desligue a extensão em cada perfil ao terminar.
- Na bandeja, **Histórico local** mostra os 15 registros mais recentes. O arquivo `~/.pata/history.json` guarda até 100 registros de horário, canal e evento, sem capturas ou argumentos digitados. Uma solicitação registrada pode ter falhado.
- Para usar outra máquina, siga o [guia de SSH](docs/pata.md#usar-a-partir-de-outra-máquina). O computador de destino precisa autorizar o canal remoto separadamente.

## Se algo não funcionar

| Sintoma | O que conferir |
| --- | --- |
| Acesso negado | Confira o pareamento e se o canal está pausado. Autorizações temporárias duram dez minutos. Depois de uma parada, reabra a conversa se necessário. |
| Ícone com `!` | Abra o cliente MCP e confira se a porta em **Opções** coincide com a do servidor. O padrão é `8765`. |
| Token recusado | Salve novamente o token da máquina onde o servidor roda. Clientes que compartilham a porta precisam usar o mesmo `AI_BROWSER_HOME`. |
| Perfil ausente | Abra o perfil, ligue a extensão e compare o código no ícone com a lista do agente. |
| Página incompleta | O Chrome restringe páginas internas e a Chrome Web Store. A leitura também pode omitir conteúdo de outros sites em iframes e componentes com shadow DOM fechado. |

## Integrações diretas

Use estas alternativas se o seu cliente MCP precisar iniciar o servidor por conta própria. **As permissões temporárias e o botão de parada da bandeja não controlam esses processos.** O identificador de instalação continua sendo `ai-browser-agent` para preservar a compatibilidade.

<details>
<summary>Claude Code, Codex e configuração manual</summary>

Com Node.js 24 no PATH, escolha um dos clientes e abra uma sessão nova depois de instalar. Para o navegador, siga o pareamento acima com o cliente aberto, sem a etapa de autorização na bandeja.

**Claude Code**

```text
/plugin marketplace add luizgdemarchi/pata-desktop
/plugin install ai-browser-agent@ai-browser-agent
```

**Codex**

```sh
codex plugin marketplace add luizgdemarchi/pata-desktop
codex plugin add ai-browser-agent@ai-browser-agent
```

**Outro cliente MCP**

Configure o transporte por entrada e saída padrão com o comando `node` e o caminho absoluto de `plugin/server.mjs` como argumento. O servidor já vem compilado. Para usar apenas o navegador, defina `AI_BROWSER_DESKTOP=0` no ambiente do servidor e reinicie o cliente.

| Variável | Função |
| --- | --- |
| `AI_BROWSER_HOME` | Pasta do token, por padrão `~/.ai-browser-agent`. |
| `AI_BROWSER_PORT` | Porta local da extensão. Ajuste o mesmo número em **Opções**. |
| `AI_BROWSER_PYTHON` | Caminho do Python que possui Pillow e pynput. |

</details>

<details>
<summary>Controle direto do desktop com Cua Driver ou Python</summary>

Para instalar o Cua Driver, execute na raiz do projeto com Node.js 24 e `tar` disponíveis.

```sh
node scripts/setup-desktop.mjs --check
node scripts/setup-desktop.mjs
```

O primeiro comando identifica o pacote. O segundo verifica o SHA-256 do download e mostra o caminho do arquivo `mcp.json`. Importe os dois servidores no cliente em substituição ao registro anterior. Mantenha a pasta do projeto no mesmo local. Para interromper o driver, desative `ai-desktop` no cliente e encerre a sessão do driver. Consulte o [exemplo de configuração](examples/cua.mcp.json).

O servidor direto também oferece `desktop_screen` e `desktop_input` por padrão. Para usá-los, instale Python 3 e execute `python3 -m pip install Pillow pynput` ou `python -m pip install Pillow pynput` no Windows. Use uma sessão gráfica desbloqueada, com X11 no Linux. Para iniciar apenas essas ferramentas, execute `node plugin/server.mjs --desktop-only`.

</details>

<details>
<summary>Referência das ferramentas e dos erros do Chrome</summary>

| Tarefa | Ferramentas |
| --- | --- |
| Listar perfis e escolher pelo código | `list_profiles`, `select_profile` |
| Criar, listar, selecionar e fechar abas da sessão | `new_tab`, `list_tabs`, `switch_tab`, `close_tab` |
| Retomar uma aba inativa a pedido do usuário | `resume_tab` |
| Navegar, identificar elementos e capturar a página | `navigate`, `read_page`, `screenshot` |
| Clicar, digitar e preencher formulários | `click`, `type`, `fill_form` |

Mantenha `tabId` como texto. Após navegar, leia a página novamente antes de usar os números dos elementos. Se a conexão cair, confirme o perfil e o resultado da última ação antes de continuar.

| Código | Como proceder |
| --- | --- |
| `[NOT_CONNECTED]` | Reconecte o mesmo perfil. |
| `[PROTOCOL_MISMATCH]` | Atualize servidor, extensão e skill juntos. |
| `[PROFILE_REQUIRED]` | Escolha o código exibido na extensão. |
| `[PROFILE_AMBIGUOUS]` | Pare até identificar um perfil único. |
| `[PROFILE_NOT_FOUND]` | Confira se o perfil escolhido está conectado. |
| `[EXTENSION_OFF]` | Ligue a extensão no perfil desejado. |
| `[DOMAIN_BLOCKED]` | Respeite o bloqueio e interrompa a tarefa nesse domínio. |
| `[ELEMENT_NOT_FOUND]` | Leia a página novamente. |
| `[ELEMENT_DISABLED]` | Confira o que falta para habilitar o controle. |
| `[ELEMENT_COVERED]` | Verifique se há algo cobrindo o controle antes de tentar de novo. |
| `[TAB_NOT_FOUND]` | Liste as abas disponíveis. |
| `[TAB_NOT_OWNED]` | Crie uma aba da sessão. |
| `[TAB_PAUSED]` | Saia da aba e peça para retomar. |
| `[FOCUS_REQUIRED]` | Autorize uma captura com foco ou recuse. |
| `[TIMEOUT]` | Confira o resultado antes de repetir a ação. |
| `[UNSUPPORTED_PAGE]` | Escolha uma página que permita extensões. |

</details>

## Desenvolvimento

Na raiz do projeto, com Node.js 24 e npm, execute os comandos abaixo.

```sh
npm ci
npm run build
npm test
```

O build verifica os tipos, gera a extensão em `dist/extension` e atualiza `plugin/server.mjs`. Inclua o servidor gerado no commit sempre que mudar. Para o teste de ponta a ponta, instale o Chrome for Testing com `npx puppeteer browsers install chrome` e rode `npm run e2e`. Esse teste usa uma pasta temporária e a porta `18765`.

Antes de publicar, sincronize a versão em [version.ts](src/shared/version.ts), nos [manifestos](test/unit/version.test.ts) e nos dois arquivos de lock. Confira a matriz de sistemas e as [exigências de assinatura](docs/pata.md#distribuição) antes de criar a tag `vX.Y.Z`.

## Licença

[MIT](LICENSE)
