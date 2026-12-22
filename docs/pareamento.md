# pata-desktop no Windows · Beta 4

Antes de instalar, use **Parar tudo** e **Sair** na versão anterior. Remova integrações diretas que controlem o desktop fora da bandeja. Instale o aplicativo da [Beta 4](https://github.com/luizgdemarchi/pata-desktop/releases/tag/pata-local-0.3.0-beta.4) e abra o pata-desktop. O instalador experimental ainda não tem assinatura de distribuição. Se o Windows exigir uma assinatura, aguarde a versão assinada.

## Parear uma vez

1. No Texugueiro local, substitua o plugin anterior. Em **Extensões → Instalar do GitHub**, cole o endereço abaixo, clique em **Buscar pacotes** e instale **pata**. Requer Node.js 24 e a mesma conta do Windows que executa a bandeja.

   ```text
   https://github.com/luizgdemarchi/pata-desktop/tree/pata-local-0.3.0-beta.4/integrations/texugueiro
   ```

2. Abra uma nova conversa. A primeira tentativa de conexão é recusada para que você possa conferir a identidade do plugin.
3. Pressione **Win+R**, abra `%USERPROFILE%\.pata\clients\local-codigo.txt` e confira o caminho do plugin. Na bandeja, escolha **Parear cliente local**. Compare os 16 caracteres do código e confirme em até dois minutos. Se você não iniciou a conexão, o caminho for estranho ou o código não coincidir, cancele. Se expirar, abra outra conversa.
4. Abra uma nova conversa e teste na Calculadora. O cliente pareado mantém acesso local à tela, ao mouse e ao teclado enquanto o pata-desktop estiver ativo. Não precisa de extensão do navegador.

**Parar tudo** interrompe as conexões. Para retomar, marque **Tela, mouse e teclado** ou saia e abra o pata-desktop novamente. **Revogar acesso local** pausa os canais e remove a confiança salva. A próxima conexão local exige novo pareamento. Faça isso antes de reinstalar o plugin em outro caminho.

O SSH exige o [comando restrito](pata.md#usar-a-partir-de-outra-máquina) com o novo relay, pareamento separado pelo item **Parear cliente SSH** e autorização temporária. Confira `remote-codigo.txt` no computador de destino. Nunca reutilize versões antigas do relay.

## Limites

A bandeja verifica uma assinatura Ed25519 por conexão, vinculada ao canal e a um desafio aleatório. Somente a chave pública aprovada fica na lista de confiança. Não envie arquivos da pasta `.pata` pelo chat. Em especial, os arquivos PEM de `clients` são chaves privadas.

O pareamento identifica uma instalação do plugin, sem distinguir conversas ou programas que executam esse mesmo plugin. Um processo com os privilégios do seu usuário pode ler a chave ou usar o relay. Mantenha sua conta do sistema exclusiva e use uma conta separada para programas que não sejam de confiança. Se suspeitar de acesso indevido, revogue o pareamento, encerre o pata-desktop e proteja a conta antes de gerar uma nova identidade.
