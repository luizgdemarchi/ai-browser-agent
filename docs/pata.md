# pata-desktop no Texugueiro

## Usar no próprio computador

Para Windows, macOS e Linux, siga o [guia de instalação e pareamento](pareamento.md). Essa versão libera o controle do desktop local somente após o primeiro pareamento. Use **Revogar acesso local** antes de trocar o plugin.

No modo Livre, o controle do desktop pode interagir com todas as janelas visíveis, inclusive o navegador. A lista de domínios da extensão vale apenas para as ferramentas da extensão. Desative servidores diretos antigos que funcionem fora da bandeja. **Parar tudo** interrompe as conexões gerenciadas e não desfaz ações já executadas.

O histórico em `~/.pata/history.json` guarda até 100 registros de horários, canais e nomes de ferramentas solicitadas, sem argumentos ou imagens. O menu mostra os 15 últimos. Use **Limpar histórico** para apagar o arquivo. A abertura de um canal não indica que uma ação foi concluída.

## Modos de uso

| Modo | Quando usar | O que a bandeja permite |
| --- | --- | --- |
| Livre (padrão inicial) | Operar vários aplicativos, inclusive trocar de janela | Controle do desktop. Chrome e SSH têm permissões separadas de dez minutos. No pacote comunitário Windows, o desktop local pareado volta a ser liberado ao abrir o aplicativo. |
| Assistente | Pedir “leia o total que aparece na Calculadora” enquanto você usa o mouse | Observação do desktop local por dez minutos. A bandeja recusa cliques e digitação do agente e bloqueia Chrome e SSH. |
| Protegido (Windows) | Autorizar uma operação por vez em um aplicativo específico | Desktop local por dez minutos. Em **Aplicativos do Protegido → Adicionar executável…**, escolha o arquivo `.exe` local do aplicativo que ficará em foco. Cada captura da janela e cada ação exigem confirmação sua. Chrome e SSH ficam bloqueados. |

No Protegido, confira o executável, a janela e a ação no diálogo. Uma captura dá origem a uma única tentativa de ação, como clicar, rolar, digitar texto curto ou pressionar uma tecla permitida. Após uma recusa, mudança de foco ou de posição da janela, peça nova captura. A janela pode conter conteúdo sobreposto e um clique aprovado pode alterar dados ou abrir outro aplicativo. Aplicativos elevados ou com janelas hospedadas por outro processo podem ser recusados.

### Trabalhar em segundo plano

No modo Livre, o agente pode operar um aplicativo enquanto você usa outro. Ele escolhe o aplicativo pela lista de janelas abertas e envia cliques e texto só para essa janela, sem trazê-la para a frente nem mover o seu ponteiro. Peça, por exemplo, “preencha o cadastro no aplicativo X em segundo plano”.

- Deixe a janela aberta. Ela pode ficar atrás de outras, mas não minimizada.
- Alguns aplicativos recusam entrada sem foco, como terminais e telas desenhadas sem controles acessíveis. No Windows, atalhos com Ctrl ou Alt também podem ser recusados. O agente deve avisar e esperar sua decisão.
- Não use a mesma janela que o agente está operando. Os dois compartilham o texto e o cursor dela.
- Com máscaras de captura, a lista de aplicativos chega oculta ao agente. Ele só consegue escolher um aplicativo abrindo-o pelo nome.
- Protegido exige a janela em foco e Assistente não permite escolher aplicativos.

### Escolher o que aparece na captura

Em **Máscaras de captura**, combine topo e rodapé (15% cada), laterais (25% cada) e centro (50% da largura por 50% da altura). A bandeja pinta essas regiões de preto em cada imagem do desktop antes de enviá-la. No Protegido, as porcentagens se referem à imagem da janela. Se mover o conteúdo, a faixa permanece na mesma parte da imagem. A máscara é manual, sem reconhecimento de senhas, e só cobre as capturas do desktop gerenciadas pela bandeja. As ferramentas da extensão Chrome têm regras próprias.

Assistente e Protegido exigem pelo menos uma máscara ou a confirmação de **Permitir capturas sem máscara**. Esse consentimento fica salvo até desmarcá-lo, adicionar uma máscara ou trocar de modo. No Livre sem máscaras, a imagem inteira pode ser enviada. Mudar o modo, os aplicativos permitidos ou as opções de captura pausa as conexões. Reautorize o canal na bandeja depois de configurar.

**Capturas incrementais** envia primeiro a imagem de referência já filtrada. Nas seguintes, o agente pode receber “Sem alterações”, um recorte com a origem `x,y` na imagem completa ou uma nova imagem completa. Some a origem às posições medidas no recorte. A pausa, a troca de conexão, uma mudança de dimensão ou 30 segundos sem nova imagem invalidam a referência. Se perder o contexto, desative a opção e reautorize para obter um quadro completo. **Indicador de ações** exibe brevemente um anel com “IA” no alvo ou no ponteiro. Ações dirigidas a uma janela específica podem ocorrer sem indicador. Ambas as opções começam desligadas.

### Parar e consultar o acesso

**Parar tudo** encerra os acessos gerenciados. O atalho global é **Ctrl+Shift+F12** (Windows e Linux) ou **Command+Shift+F12** (macOS) quando registrado. Bloquear a tela ou suspender o sistema também pausa os canais quando o aplicativo recebe o evento. Para retomar, escolha o canal na bandeja e confira a tela antes de repetir uma ação.

No Windows, ative **Pausa automática e Esc duplo** e aguarde o estado **ativos**. Durante os três segundos monitorados após uma ação do desktop, atividade física do mouse ou do teclado pode pausar todos os canais. Depois da versão 0.4.1, ações em segundo plano não iniciam esse monitoramento, para você continuar usando o computador. Para parar a qualquer momento, pressione e solte Esc duas vezes em até 600 ms. Se o observador ficar indisponível, a bandeja pausa os acessos. Use **Diagnóstico local** para conferir o estado do observador, atalho, modo, pareamento, permissões e disponibilidade do driver.

Em **Comandos locais**, escolha **Parar tudo**, **Diagnóstico**, **Estado do acesso**, **Que horas são**, **Que dia é hoje** ou **Abrir calculadora** diretamente na bandeja. As cinco primeiras opções funcionam durante a pausa. Abrir a calculadora exige modo Livre, desktop local autorizado, confirmação e calculadora disponível no sistema.

No Windows, **Ouvir um comando · microfone local** inicia uma escuta por clique. Diga uma das seis frases do menu. O reconhecimento usa o motor local pt-BR de System.Speech e o microfone padrão, sem enviar áudio para um serviço de voz. **Ouvindo… · Cancelar escuta** interrompe a tentativa. Se faltar reconhecedor pt-BR, permissão ou microfone, use os comandos do menu. O menu também funciona no macOS e Linux.

### Teste prático com a Calculadora

1. Após parear, abra a Calculadora manualmente e faça 6 × 7. Em **Modo → Assistente**, marque **Rodapé · 15%**, mantenha o resultado fora da faixa e autorize **Observar tela local · 10 minutos**. Peça “Leia o resultado e diga que parte da imagem está coberta”. Espere 42 e uma faixa preta embaixo.
2. Ainda no Assistente, peça que o agente aperte uma tecla na Calculadora. Confira se o resultado permanece 42. Habilite **Capturas incrementais**, reautorize e peça duas capturas da mesma tela estática. Uma alteração pequena pode chegar como recorte. Confira se a faixa permanece coberta quando o conteúdo por baixo muda.
3. No Windows, abra um editor simples com um documento vazio e escolha o seu executável no **Protegido**. Se o aplicativo hospedar a janela em outro processo, use um editor com janela própria. Configure uma máscara, autorize **Tela, mouse e teclado** e peça “Capture a janela e digite teste”. Confirme a captura, cancele a ação e confira que o documento continua vazio. Peça nova captura, aprove a digitação e confira o texto.
4. Acione **Parar tudo** e tente obter nova captura. Confira a recusa e **Comandos locais → Estado do acesso**. No Windows, repita após reautorizar com **Pausa automática e Esc duplo · ativos** e use os dois Esc. Para testar o microfone, clique em **Ouvir um comando** e diga “Que horas são”. O horário deve aparecer no próprio computador.

## Usar a partir de outra máquina

O [plugin pata-desktop remoto](https://github.com/luizgdemarchi/pata-desktop/tree/main/integrations/texugueiro-ssh) usa OpenSSH. Requer uma conexão privada já autorizada até o PC e uma chave dedicada. O pata-desktop não altera o servidor SSH, não abre portas públicas e não aceita senhas interativas. Não compartilhe a chave privada no chat.

No PC, salve [relay.cjs](../integrations/texugueiro/relay.cjs) em um caminho estável. Configure a chave pública no OpenSSH do mesmo usuário da bandeja com comando forçado. Em sistemas com suporte a `restrict`, o formato de uma linha de `authorized_keys` é

```text
restrict,command="/caminho/absoluto/node /caminho/absoluto/relay.cjs --ssh" ssh-ed25519 CHAVE_PUBLICA_DEDICADA
```

Adapte os caminhos ao sistema e valide que o servidor respeita o comando forçado e proíbe terminal e encaminhamentos. Se isso não for suportado, não habilite essa chave. O comando aceita somente `desktop` ou `chrome`. O cliente não seleciona um programa arbitrário.

Na pasta pessoal da conta que executa o agente do Texugueiro, use `~/.pata/ssh_config` com o alias abaixo. Grave em `~/.pata/known_hosts` a chave de host conferida por outro canal confiável. Restrinja os arquivos à conta correta.

```sshconfig
Host pata-pc
  HostName pc.exemplo.interno
  User usuario
  IdentityFile /caminho/absoluto/chave_dedicada
```

Selecione o modo Livre no destino. Importe o plugin remoto, inicie uma conexão e confira o código de pareamento SSH conforme o [guia](pareamento.md). Abra outra conversa e autorize **SSH · Controle do computador** ou **SSH · Perfis do Chrome** na bandeja do destino. A autorização local comum não libera clientes remotos. Para revogar, use **Revogar acesso SSH** e remova a chave dedicada do servidor. Não use um login SSH irrestrito como substituto.

## Distribuição

A versão comunitária usa assinatura de procedência do GitHub Actions com Sigstore. Para conferir um instalador antes de abrir, baixe também o arquivo `provenance.json` da mesma versão. Na pasta dos dois arquivos, use o GitHub CLI com suporte a `gh attestation verify`. Substitua o nome do instalador e o texto COMMIT pelo SHA completo que você conferiu no histórico da versão.

```sh
gh attestation verify Pata-0.4.0-Windows-x64.exe --bundle provenance.json --repo luizgdemarchi/pata-desktop --signer-workflow luizgdemarchi/pata-desktop/.github/workflows/community.yml --source-ref refs/heads/main --source-digest COMMIT --deny-self-hosted-runners
```

Prossiga somente se a verificação passar. O SHA-256 sozinho serve para comparar arquivos. O atestado assinado vincula o conteúdo ao fluxo, ao repositório e ao commit. Ele não garante que o código esteja livre de falhas. A partir da 0.4.1, o botão da bandeja baixa a próxima versão estável da edição comunitária, confere tamanho e SHA-256 fornecidos pela API do GitHub e abre o instalador ou substitui o AppImage. Essa conferência depende do GitHub. Para verificar também o atestado Sigstore antes de executar, use o procedimento manual acima. A versão comunitária não tem Authenticode nem notarização Apple. Respeite os bloqueios do sistema.

Para publicar, execute `community.yml` na main com a versão dos dois manifestos. Ele testa o código, empacota seis instaladores, assina e verifica a procedência e testa a rejeição de uma cópia alterada. O fluxo separado `release.yml` para tags v exige os certificados nativos. Use apenas um fluxo por versão.
