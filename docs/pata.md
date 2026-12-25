# Usar o pata-desktop

Comece pelo [guia de instalação e pareamento](pareamento.md).

O agente enxerga as janelas abertas e pode operar qualquer aplicativo com as permissões da sua conta, inclusive o navegador e as contas abertas nele. **Parar tudo** interrompe as conexões e não desfaz ações já executadas.

O histórico em `~/.pata/history.json` guarda até 100 registros de horário, canal e nome da ferramenta, sem argumentos ou imagens. O menu mostra os 15 últimos. **Limpar histórico** apaga o arquivo. Um registro indica que a ação foi solicitada, não que foi concluída.

## Modos de uso

| Modo | Quando usar | O que a bandeja permite |
| --- | --- | --- |
| Livre (inicial) | Deixar o agente trabalhar em vários aplicativos | Todas as ferramentas. No pacote comunitário Windows, o cliente local pareado volta a ser liberado ao abrir o aplicativo. Nos demais e no SSH, a autorização dura dez minutos. |
| Assistente | Pedir “o que esta tela quer que eu faça?” enquanto você usa o mouse | Listar janelas e monitores e capturar, por dez minutos. Cliques e digitação são recusados. SSH fica bloqueado. |
| Protegido (Windows) | Autorizar uma operação por vez em um aplicativo específico | Captura, clique, digitação curta, tecla e rolagem na janela em foco, por dez minutos, cada uma com a sua confirmação. SSH fica bloqueado. |

Trocar de modo pausa as conexões.

No Protegido, escolha antes o `.exe` em **Aplicativos do Protegido → Adicionar executável…**. Confira o executável, a janela e a ação em cada diálogo. Uma captura dá origem a uma única tentativa de ação. Após uma recusa ou mudança de foco ou de posição, o agente precisa capturar de novo. A janela pode conter conteúdo sobreposto e um clique aprovado pode alterar dados ou abrir outro aplicativo. Aplicativos elevados ou com janelas hospedadas por outro processo podem ser recusados.

### Trabalhar em segundo plano

No modo Livre, as ações em uma janela acontecem em segundo plano. O agente fala direto com a janela escolhida, sem trazê-la para a frente, mover o seu ponteiro ou usar a sua área de transferência. Peça, por exemplo, “preencha o cadastro no aplicativo X enquanto eu escrevo”.

- Deixe a janela aberta. Ela pode ficar atrás de outras, mas não minimizada.
- Não use a mesma janela que o agente está operando. Os dois compartilham o texto e o cursor dela.
- Alguns aplicativos tomam o foco por um instante ao abrir. O pata-desktop devolve a sua janela para a frente. Espere a abertura antes de continuar digitando.
- Navegadores totalmente cobertos podem parar de desenhar no Windows. Deixe uma parte da janela visível.

Alguns aplicativos só aceitam entrada quando estão em foco. No Windows, isso vale para terminais, atalhos com Ctrl ou Alt e a barra de menus. Também é comum em telas desenhadas sem controles acessíveis. Nesses casos, a ferramenta responde `[FOREGROUND_REQUIRED]` sem agir. O agente deve tentar outro caminho e, se não houver, pedir a sua concordância para usar o mouse e o teclado. O mesmo vale para trazer uma janela para a frente e para clicar na captura de um monitor inteiro.

Aplicativos abertos como administrador, a tela de bloqueio e as telas de consentimento do Windows ficam fora do alcance.

No Linux, o driver lê os controles acessíveis por AT-SPI. Prefira ações pelo número do controle. Quando o sistema não informa a ordem das janelas, escolha a janela explicitamente em `list_windows` antes de capturar. O aplicativo deve estar aberto na sessão gráfica de quem autorizou o acesso, inclusive para clientes SSH.

Em Wayland, o compositor pode omitir a imagem ou impedir a ativação de uma janela. Se não for possível confirmar a identidade da janela, interrompa a tarefa. X11 é a sessão testada em Ubuntu x64 e ARM64.

### Vários monitores

O agente captura uma janela em qualquer monitor ou um monitor inteiro pelo número. As posições são convertidas para a escala de cada monitor. Se você conectar, remover ou reorganizar monitores durante o trabalho, a captura anterior deixa de valer e ele precisa olhar de novo.

### Escolher o que aparece na captura

Em **Máscaras de captura**, combine topo e rodapé (15% cada), laterais (25% cada) e centro (50% da largura por 50% da altura). A bandeja pinta essas regiões de preto em cada imagem antes de enviá-la. As porcentagens se referem à imagem capturada, seja uma janela ou um monitor. A máscara é manual, não reconhece senhas e não acompanha o conteúdo.

Com uma máscara ativa, os títulos das janelas e a lista de controles também deixam de ser enviados, porque poderiam repetir o texto coberto. O agente continua vendo os nomes dos aplicativos e trabalha pela imagem.

Assistente e Protegido exigem pelo menos uma máscara ou a confirmação de **Permitir capturas sem máscara**. Esse consentimento fica salvo até desmarcá-lo, adicionar uma máscara ou trocar de modo. No Livre sem máscaras, a imagem inteira pode ser enviada. Mudar o modo, os aplicativos permitidos ou as opções de captura pausa as conexões.

**Capturas incrementais** envia só o que mudou desde a última imagem da mesma conexão. O agente pode receber “Sem alterações” ou um recorte com a posição dele na imagem completa. A pausa, a troca de conexão, uma mudança de tamanho ou 30 segundos sem nova imagem trazem de volta a imagem completa.

**Indicador de ações** mostra um anel com “IA” quando o agente usa o mouse ou o teclado de verdade. Ações em segundo plano não mostram o anel. As duas opções começam desligadas.

### Parar e consultar o acesso

**Parar tudo** encerra os acessos. O atalho global é **Ctrl+Shift+F12** (Windows e Linux) ou **Command+Shift+F12** (macOS), quando disponível. Bloquear a tela ou suspender o sistema também pausa.

No Windows, ative **Pausa automática e Esc duplo** e aguarde o estado **ativos**. Usar o mouse ou o teclado nos três segundos após uma ação em primeiro plano pausa o acesso. Ações em segundo plano não iniciam esse período, para você continuar trabalhando. Para parar a qualquer momento, pressione Esc duas vezes em até 600 ms. Se o observador ficar indisponível, a bandeja pausa os acessos.

**Diagnóstico local** mostra o estado do observador, do atalho, do modo, do pareamento, das permissões e do driver.

Em **Comandos locais**, escolha **Parar tudo**, **Diagnóstico**, **Estado do acesso**, **Que horas são**, **Que dia é hoje** ou **Abrir calculadora**. As cinco primeiras opções funcionam durante a pausa. Abrir a calculadora exige modo Livre, controle local autorizado e confirmação.

No Windows, **Ouvir um comando · microfone local** escuta uma dessas seis frases por clique. O reconhecimento usa o motor local pt-BR do sistema, sem enviar áudio. **Ouvindo… · Cancelar escuta** interrompe. Se faltar reconhecedor, permissão ou microfone, use o menu.

### Teste prático

1. **Segundo plano.** Abra o Bloco de Notas e, por cima dele, outro programa. Escreva no outro programa enquanto pede “Digite uma lista de compras no Bloco de Notas em segundo plano”. O seu cursor e o seu texto não devem mudar.
2. **Assistente.** Faça 6 × 7 na Calculadora. Em **Modo → Assistente**, marque **Rodapé · 15%** e autorize **Observar tela local · 10 minutos**. Peça “Leia o resultado e diga que parte da imagem está coberta”. Depois, peça para apertar uma tecla e confira que o resultado continua 42.
3. **Protegido, no Windows.** Abra um editor com um documento vazio e adicione o executável dele. Configure uma máscara, autorize **Tela, mouse e teclado** e peça “Capture a janela e digite teste”. Confirme a captura e cancele a ação. O documento deve continuar vazio. Peça nova captura, aprove a digitação e confira o texto.
4. **Parada.** Use **Parar tudo** e peça outra captura. Ela deve ser recusada. No Windows, repita com **Pausa automática e Esc duplo · ativos** e pressione Esc duas vezes.

## Usar a partir de outra máquina

O [plugin remoto](https://github.com/luizgdemarchi/pata-desktop/tree/main/integrations/texugueiro-ssh) usa OpenSSH. Requer uma conexão privada já autorizada até o PC e uma chave dedicada. O pata-desktop não altera o servidor SSH, não abre portas públicas e não aceita senhas interativas. Não compartilhe a chave privada no chat.

No PC, salve [relay.cjs](../integrations/texugueiro/relay.cjs) em um caminho estável e instale o Node.js 24. Configure a chave pública no OpenSSH do mesmo usuário da bandeja com comando forçado. Em sistemas com suporte a `restrict`, use uma linha neste formato em `authorized_keys`:

```text
restrict,command="/caminho/absoluto/node /caminho/absoluto/relay.cjs --ssh" ssh-ed25519 CHAVE_PUBLICA_DEDICADA
```

Adapte os caminhos ao sistema e valide que o servidor respeita o comando forçado e proíbe terminal e encaminhamentos. Se isso não for suportado, não habilite essa chave. O conector aceita somente o canal `desktop`. O cliente não escolhe um programa.

Na pasta pessoal da conta que executa o agente, crie `~/.pata/ssh_config` com o alias abaixo. Grave em `~/.pata/known_hosts` a chave de host conferida por outro canal confiável. Restrinja os arquivos a essa conta.

```sshconfig
Host pata-pc
  HostName pc.exemplo.interno
  User usuario
  IdentityFile /caminho/absoluto/chave_dedicada
```

Selecione o modo Livre no destino. Importe o plugin remoto, inicie uma conexão, confira `remote-codigo.txt` e escolha **Parear cliente SSH**. Abra outra conversa e autorize **SSH · Controle do computador** na bandeja do destino. A autorização local não libera clientes remotos. Para revogar, use **Revogar acesso SSH** e remova a chave dedicada do servidor. Não use um login SSH irrestrito como substituto.

## Distribuição

O instalador inclui o Electron, o [Cua Driver](https://github.com/trycua/cua) da mesma arquitetura e o conector. O driver é baixado durante a compilação e conferido por SHA-256.

A versão comunitária usa assinatura de procedência do GitHub Actions com Sigstore. Para conferir um instalador antes de abrir, baixe também o arquivo `provenance.json` da mesma versão. Na pasta dos dois arquivos, use o GitHub CLI com suporte a `gh attestation verify`. Substitua o nome do instalador e o texto COMMIT pelo SHA completo que você conferiu no histórico da versão.

```sh
gh attestation verify Pata-0.5.1-Windows-x64.exe --bundle provenance.json --repo luizgdemarchi/pata-desktop --signer-workflow luizgdemarchi/pata-desktop/.github/workflows/community.yml --source-ref refs/heads/main --source-digest COMMIT --deny-self-hosted-runners
```

Prossiga somente se a verificação passar. O atestado vincula o conteúdo ao fluxo, ao repositório e ao commit. Ele não garante que o código esteja livre de falhas. A versão comunitária não tem Authenticode nem notarização Apple.

**Verificar atualizações** baixa a próxima versão estável da edição comunitária, confere tamanho e SHA-256 fornecidos pela API do GitHub e abre o instalador ou substitui o AppImage. Essa conferência depende do GitHub. Para verificar também o atestado Sigstore antes de executar, use o procedimento manual acima.

Para publicar, execute `community.yml` na main com a versão dos manifestos. Ele testa o código, opera aplicativos reais no Windows x64 e ARM64, empacota seis instaladores, assina, verifica a procedência e testa a rejeição de uma cópia alterada. O fluxo separado `release.yml`, para tags `v`, exige os certificados nativos. Use apenas um fluxo por versão.
