# Instalar e parear o pata-desktop

## Instalar o aplicativo

Se já usa o pata-desktop, escolha **Parar tudo** e **Sair** antes de instalar. Baixe o pacote nas [versões publicadas](https://github.com/luizgdemarchi/pata-desktop/releases) e [verifique a assinatura de origem](pata.md#distribuição). Use x64 para Intel ou AMD e arm64 para Windows ARM, Apple Silicon ou Linux ARM de 64 bits. Se o Windows exigir uma assinatura, aguarde a versão assinada.

| Sistema | Instalação |
| --- | --- |
| Windows | Execute o `.exe` na mesma conta que usa o agente. |
| macOS | Abra o `.dmg`, copie o aplicativo para Aplicativos e abra-o. Autorize Gravação da Tela e Acessibilidade em Privacidade e Segurança. |
| Linux | Dê permissão de execução ao `.AppImage` e abra-o na sua sessão gráfica. Prefira X11. No Wayland, captura, entrada e atalhos dependem do compositor. |

O instalador traz tudo o que o controle do computador usa. Você não precisa de Python nem de extensão do navegador.

## Conectar o agente

Abra o pata-desktop antes de continuar.

**Texugueiro.** Em **Extensões → Instalar do GitHub**, cole o endereço abaixo, clique em **Buscar pacotes** e instale **pata**. O plugin requer Node.js 24.

```text
https://github.com/luizgdemarchi/pata-desktop/tree/main/integrations/texugueiro
```

**Claude Code e Codex, com o comando da bandeja.** Escolha **Conectar um cliente**, copie o comando do seu agente e execute-o no terminal. O comando usa o próprio aplicativo e dispensa a instalação do Node.js. No Linux, abra o AppImage antes de iniciar o cliente. O Pata atualiza o caminho do executável em `~/.pata/pata-runtime` a cada início.

**Claude Code e Codex, com o plugin.** O plugin acrescenta as instruções de uso para o agente. Requer Node.js no PATH. Não use junto com o comando da bandeja, para não duplicar as ferramentas.

```text
/plugin marketplace add luizgdemarchi/pata-desktop
/plugin install pata@pata-desktop
```

```sh
codex plugin marketplace add luizgdemarchi/pata-desktop
codex plugin add pata@pata-desktop
```

**Outro cliente MCP.** Em **Conectar um cliente → outro cliente MCP**, copie o bloco JSON para a configuração de servidores do seu cliente.

## Parear uma vez

1. Abra uma conversa nova no agente. A primeira conexão é recusada para que você confira a identidade dele.
2. Abra o arquivo do código. No Windows, pressione **Win+R** e digite `%USERPROFILE%\.pata\clients\local-codigo.txt`. No macOS e no Linux, abra `~/.pata/clients/local-codigo.txt`. A segunda linha mostra o caminho do cliente.
3. Na bandeja, escolha **Parear cliente local**. Compare os 16 caracteres e confirme em até dois minutos. Cancele se você não iniciou a conexão, se o caminho for estranho ou se o código não coincidir.
4. Abra outra conversa e peça um teste na Calculadora. Se a bandeja não mostrar **Tela, mouse e teclado · até pausar**, marque **Tela, mouse e teclado** e confirme os dez minutos.

Para usar mais de um agente, conecte o segundo e escolha **Parear outro cliente local**. São aceitos até oito. **Revogar acesso local** pausa tudo e remove todos os clientes locais. A próxima conexão exige novo pareamento.

O acesso por SSH tem [preparação](pata.md#usar-a-partir-de-outra-máquina), pareamento e autorização próprios. Confira `remote-codigo.txt` no computador de destino.

## Pausar e retomar

**Parar tudo** interrompe as conexões. Para retomar, marque o canal de novo na bandeja. Sair e abrir o aplicativo só libera o acesso sozinho quando o canal indica **até pausar**.

A conversa do agente continua ativa durante a pausa. O próximo pedido depois da liberação abre uma sessão nova e autenticada. Peça para ele conferir a tela antes de repetir uma ação interrompida, porque ela pode ter sido executada.

Depois de atualizar o aplicativo, abra uma conversa nova no agente. Se o instalador avisar que o pata-desktop está em uso, feche o agente e tente de novo.

## Limites do pareamento

A bandeja verifica uma assinatura Ed25519 a cada conexão, vinculada ao canal e a um desafio aleatório. Só as chaves públicas aprovadas ficam na lista de confiança. Não envie arquivos da pasta `.pata` pelo chat. Os arquivos PEM de `clients` são chaves privadas.

O pareamento identifica uma instalação do cliente, sem distinguir conversas ou programas que executam essa mesma instalação. Mudar o caminho do plugin muda a identidade. Atualizar a versão dentro da mesma pasta de plugins não muda.

Um processo com os privilégios do seu usuário pode ler a chave ou usar o conector. Use outra conta do sistema para programas em que não confia. Se suspeitar de acesso indevido, revogue o pareamento, encerre o pata-desktop e proteja a conta antes de parear de novo.
