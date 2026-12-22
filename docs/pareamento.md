# Instalar e parear o pata-desktop

Antes de instalar, use **Parar tudo** e **Sair** na versão anterior. Remova integrações diretas que controlem o desktop fora da bandeja. Baixe o instalador nas [versões publicadas](https://github.com/luizgdemarchi/pata-desktop/releases). Antes de abrir uma versão comunitária, [verifique a assinatura de origem](pata.md#distribuição). Se o Windows exigir uma assinatura, aguarde a versão assinada.

Para usar os controles deste guia, confira **Versão 0.4.0** na bandeja. Escolha o pacote para seu sistema e processador na página da versão. Use x64 para Intel/AMD e arm64 para Windows ARM, Apple Silicon ou Linux ARM de 64 bits.

| Sistema | Instalação e sessão |
| --- | --- |
| Windows | Execute o instalador `.exe` na conta que usará o Texugueiro. Janelas elevadas e telas de consentimento do Windows podem impedir o controle. |
| macOS | Abra o `.dmg`, copie o aplicativo para Aplicativos e abra-o na sessão gráfica. Confira Gravação da Tela e Acessibilidade em Privacidade e Segurança. |
| Linux | Dê permissão de execução ao `.AppImage` e abra-o na sessão gráfica do seu usuário. Prefira X11. No Wayland, captura, entrada e atalhos dependem do compositor. |

## Parear uma vez

1. Abra o pata-desktop. No Texugueiro local, substitua o plugin anterior. Em **Extensões → Instalar do GitHub**, cole o endereço abaixo, clique em **Buscar pacotes** e instale **pata**. Requer Node.js 24 e a mesma conta do sistema que executa a bandeja.

   ```text
   https://github.com/luizgdemarchi/pata-desktop/tree/main/integrations/texugueiro
   ```

2. Abra uma nova conversa. A primeira tentativa de conexão é recusada para que você possa conferir a identidade do plugin.
3. No Windows, pressione **Win+R**, abra `%USERPROFILE%\.pata\clients\local-codigo.txt` e confira o caminho do plugin. No macOS e Linux, abra `~/.pata/clients/local-codigo.txt`. Na bandeja, escolha **Parear cliente local**. Compare os 16 caracteres do código e confirme em até dois minutos. Se você não iniciou a conexão, o caminho for estranho ou o código não coincidir, cancele. Se expirar, abra outra conversa.
4. Abra uma nova conversa e teste na Calculadora. No modo Livre do pacote comunitário Windows, **Tela, mouse e teclado · até pausar** indica acesso contínuo. Nos demais pacotes, marque **Tela, mouse e teclado** e confirme os dez minutos. O teste dispensa a extensão do navegador.

**Parar tudo** interrompe as conexões. Para retomar, habilite o canal na bandeja. No Assistente, o item se chama **Observar tela local · 10 minutos**. Sair e reabrir só restaura automaticamente o canal quando ele indica **até pausar**. **Revogar acesso local** pausa os canais e remove a confiança salva. A próxima conexão local exige novo pareamento. Faça isso antes de reinstalar o plugin em outro caminho.

O SSH exige o [comando restrito](pata.md#usar-a-partir-de-outra-máquina) com o novo relay, pareamento separado pelo item **Parear cliente SSH** e autorização temporária. Confira `remote-codigo.txt` no computador de destino. Nunca reutilize versões antigas do relay.

## Retomar sem reconectar o MCP

Atualize o [plugin local](../integrations/texugueiro) pela branch `main` e reinicie o cliente MCP uma vez. Se configurou o Claude Code manualmente, substitua o [relay.cjs](../integrations/texugueiro/relay.cjs) no mesmo caminho indicado na segunda linha de `local-codigo.txt`. Mudar o caminho muda a identidade do plugin e exige novo pareamento. O relay atualizado também funciona com o aplicativo 0.3.0.

Depois da primeira conexão, o plugin mantém a conversa ativa quando o driver cai ou a bandeja pausa. Após bloquear, suspender ou usar **Parar tudo**, marque o canal de desktop correspondente ao modo para voltar a autorizar o acesso. Se você saiu do aplicativo, abra-o novamente. O próximo pedido inicia uma nova sessão autenticada. Confira a tela antes de repetir uma ação interrompida, pois ela pode ter sido executada. A revogação continua exigindo pareamento. Esse comportamento vale para o desktop local, sem alterar SSH e Chrome.

## Limites

A bandeja verifica uma assinatura Ed25519 por conexão, vinculada ao canal e a um desafio aleatório. Somente a chave pública aprovada fica na lista de confiança. Não envie arquivos da pasta `.pata` pelo chat. Em especial, os arquivos PEM de `clients` são chaves privadas.

O pareamento identifica uma instalação do plugin, sem distinguir conversas ou programas que executam esse mesmo plugin. Um processo com os privilégios do seu usuário pode ler a chave ou usar o relay. Mantenha sua conta do sistema exclusiva e use uma conta separada para programas que não sejam de confiança. Se suspeitar de acesso indevido, revogue o pareamento, encerre o pata-desktop e proteja a conta antes de gerar uma nova identidade.
