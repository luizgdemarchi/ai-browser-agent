# pata-desktop

**As mãos da sua IA.**

O pata-desktop permite que um agente de IA veja e opere o seu computador pelas APIs nativas do sistema. Ele lista janelas, captura a tela, clica, digita, rola e arrasta em qualquer aplicativo, inclusive no navegador que você já usa. Não há extensão para instalar. Sempre que o aplicativo permite, o trabalho acontece em segundo plano, sem mexer no seu mouse, no seu teclado ou na sua área de transferência.

**[Baixar pata-desktop](https://github.com/luizgdemarchi/pata-desktop/releases)** · [Instalar e parear](docs/pareamento.md) · [Modos e limites](docs/pata.md) · [Acesso remoto](docs/pata.md#usar-a-partir-de-outra-máquina)

Funciona com Texugueiro, Claude Code, Codex e outros clientes MCP, no Windows, macOS e Linux, em x64 e ARM64. [Confira a assinatura Sigstore](docs/pata.md#distribuição) antes de abrir um instalador comunitário e respeite os bloqueios do sistema.

## Primeiro teste no Windows

1. Baixe o instalador **x64** para Intel ou AMD, ou **arm64** para Windows ARM. Se já usa o pata-desktop, feche-o em **Sair** antes de instalar.
2. Abra o pata-desktop. Na bandeja, use **Conectar um cliente**, escolha o seu agente e copie o comando. No Texugueiro, instale o [plugin](docs/pareamento.md#conectar-o-agente).
3. Abra uma conversa nova. A primeira conexão é recusada até você conferir o código e escolher **Parear cliente local** na bandeja.
4. Em outra conversa, peça “Abra a Calculadora, faça 6 × 7 e leia o resultado”. Confira **42** na tela.
5. Para interromper, use **Parar tudo** na bandeja ou **Ctrl+Shift+F12**.

No pacote comunitário para Windows, o modo **Livre** libera o cliente pareado até uma pausa e volta a liberá-lo ao abrir o aplicativo. No macOS e no Linux, autorize na bandeja por dez minutos.

## Voz ao vivo no Windows

Na bandeja, selecione **Voz ao vivo · comandos locais** e espere aparecer **Ouvindo**. Diga “Que horas são” e depois “Estado do acesso”. O painel mostra a última resposta e volta a ouvir automaticamente. É preciso ter microfone e reconhecimento de fala local em português do Brasil no Windows.

Com o modo **Livre** e o controle local autorizado, “Abrir calculadora”, “Abrir bloco de notas” e “Abrir explorador de arquivos” abrem o aplicativo sem confirmação adicional. Outras pessoas próximas também podem acionar esses comandos.

Feche o painel ou diga **Encerrar voz** para desligar o microfone. **Parar tudo** também pausa o acesso dos clientes. A sessão usa apenas as frases do painel. O Pata não grava o áudio em arquivo nem envia a fala para o agente de IA.

### Conversa com IA

Para pedidos livres, use um cliente MCP local pareado com a ferramenta `voice_turn` e o ditado pt-BR do Windows.

1. No modo **Livre**, autorize o controle local e escolha **Conversa com IA · enviar transcrições** na bandeja.
2. Envie a frase com o código do painel ao agente em até dois minutos. O microfone só inicia quando o cliente conecta.
3. Espere **Ouvindo** e diga algo como “Abra a Calculadora e faça seis vezes sete”. Confira a transcrição e a resposta na tela. Espere **Ouvindo** novamente antes de continuar.
4. Para ouvir também o início de cada resposta (até 400 caracteres), marque **Ler respostas da IA em voz alta**. A leitura usa uma voz do Windows.
5. Diga “Encerrar voz” durante a escuta ou feche o painel a qualquer momento. Isso pausa o controle local. **Parar tudo** também interrompe o acesso remoto.

A fala de qualquer pessoa próxima pode virar um pedido. O cliente recebe texto e pode enviá-lo ao provedor de IA e guardar a conversa. O painel mantém até oito respostas até fechar. As capturas e ações seguem as permissões do modo Livre. Durante a execução e a leitura o microfone não aceita comandos. Para interromper uma ação, feche o painel ou use **Ctrl+Shift+F12**.

O agente precisa continuar chamando a ferramenta entre os pedidos. Se ele parar de responder, a sessão termina após dois minutos de espera por uma resposta. Se a ferramenta estiver ausente, atualize o Pata e abra uma nova conversa no cliente.

## Primeiro teste no Linux

1. Salve o AppImage da sua arquitetura em uma pasta permanente, dê permissão de execução e abra-o na sessão gráfica. Para controle de janelas, prefira X11.
2. Use **Conectar um cliente** na bandeja e siga o [pareamento](docs/pareamento.md). O comando da bandeja executa o conector com o próprio AppImage.
3. No modo **Livre**, autorize **Tela, mouse e teclado** por dez minutos. Abra um editor com um documento vazio, deixe a janela aberta e volte a outra janela.
4. Peça “Escreva Linux no documento vazio do editor em segundo plano e confira o texto sem mudar meu foco”. Para interromper, use **Parar tudo**.

Os aplicativos que expõem controles por AT-SPI permitem agir diretamente nesses controles. No Wayland, o compositor pode limitar a captura, o foco e a entrada. Consulte [os limites de segundo plano](docs/pata.md#trabalhar-em-segundo-plano).

## O que o agente pode fazer

| Ferramenta | Para que serve |
| --- | --- |
| `list_windows`, `list_displays` | Encontrar a janela ou o monitor certo. |
| `screenshot` | Ver uma janela, mesmo coberta por outras, com os controles numerados. Ou ver um monitor inteiro. |
| `open_app` | Abrir um aplicativo ou um endereço no navegador padrão. |
| `click`, `type_text`, `set_value`, `press_keys` | Acionar controles e preencher campos. |
| `scroll`, `drag`, `menu`, `hover` | Rolar, arrastar, escolher no menu e apontar. |
| `focus_window` | Trazer uma janela para a frente. |

Cada ação parte de uma captura e devolve outra, para o agente conferir o que mudou. Se um aplicativo só aceitar a ação com o seu mouse, o seu teclado ou o foco, a ferramenta responde `[FOREGROUND_REQUIRED]` sem agir. O agente deve explicar e pedir a sua concordância.

## Você decide

- **Livre** permite operar todos os aplicativos. **Assistente** só deixa o agente olhar. **Protegido**, no Windows, pede a sua confirmação para cada captura e cada ação em um aplicativo autorizado. [Compare os modos](docs/pata.md#modos-de-uso).
- **Máscaras de captura** pintam de preto áreas fixas da imagem antes de enviá-la.
- **Parar tudo**, o atalho global, bloquear a tela e suspender o computador interrompem o acesso. No Windows, também há Esc duas vezes.
- **Histórico local** guarda até 100 registros de horário, canal e ferramenta, sem imagens nem textos digitados.

O pareamento identifica o cliente instalado. Programas com os mesmos privilégios da sua conta podem executá-lo ou ler a chave dele.

## Atualizar da versão 0.4

A partir da 0.4.1, use **Verificar atualizações → Baixar e instalar** na bandeja. A 0.4.0 e as anteriores precisam de uma última instalação manual.

A versão 0.5.0 remove a extensão do Chrome e muda as ferramentas. Depois de atualizar o aplicativo:

1. Atualize o plugin no Texugueiro e abra uma conversa nova. O pareamento é mantido se o plugin continuar na mesma pasta.
2. No Claude Code ou no Codex, remova o plugin antigo `ai-browser-agent` e siga [Conectar o agente](docs/pareamento.md#conectar-o-agente).
3. Se instalou a extensão **pata-desktop** no Chrome, remova-a em `chrome://extensions`. A pasta `~/.ai-browser-agent`, onde ficava o token dela, pode ser apagada.

A lista de domínios bloqueados fazia parte da extensão e deixou de existir. O agente opera o navegador como qualquer outro aplicativo, com as contas que estiverem abertas nele.

## Se algo não funcionar

| Sintoma | O que conferir |
| --- | --- |
| Acesso negado | Veja na bandeja se o cliente está pareado e se o controle está liberado. Autorizações temporárias duram dez minutos. |
| Agente sem as ferramentas | Abra o pata-desktop antes da conversa. Confira a conexão em **Conectar um cliente**. |
| Janela minimizada | Restaure a janela. Ela pode ficar atrás de outras. |
| Navegador com imagem atrasada | Deixe uma parte da janela visível. O navegador pode parar de desenhar quando fica totalmente coberto. |
| Aplicativo aberto como administrador | O Windows bloqueia o controle. Opere você mesmo ou abra o aplicativo sem elevação. |
| Tela preta no macOS | Autorize Gravação da Tela e Acessibilidade em Privacidade e Segurança. |

## Desenvolvimento

Com Node.js 24 e npm, na raiz do projeto:

```sh
npm ci
npm run typecheck
npm test
node scripts/setup-desktop.mjs --stage
node desktop/probe.cjs
npm ci --prefix desktop
npm start --prefix desktop
```

`setup-desktop.mjs` baixa o [Cua Driver](https://github.com/trycua/cua), confere o SHA-256 fixado em [desktop-packages.json](scripts/desktop-packages.json) e o coloca em `desktop/driver`. `probe.cjs` confirma que o driver oferece tudo o que o aplicativo usa.

O aplicativo fica em [desktop](desktop) e os plugins em [integrations](integrations). Os testes em [test/e2e](test/e2e) usam o mouse e o teclado de verdade. Por isso só rodam no GitHub Actions, em máquinas descartáveis com Windows x64, Windows ARM64 e Linux.

Antes de publicar, sincronize a versão nos [manifestos](test/unit/version.test.ts) e confira [como distribuir](docs/pata.md#distribuição).

## Licença

[MIT](LICENSE)
