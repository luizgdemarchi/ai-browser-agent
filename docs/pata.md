# Pata no Texugueiro

## Usar no próprio computador

1. Baixe o pacote do seu sistema nos [artefatos de instalação](https://github.com/luizgdemarchi/ai-browser-agent/actions/runs/50857821479). Extraia o ZIP de transporte do GitHub. Windows usa instalador EXE, macOS usa DMG e Linux usa AppImage. Estes pacotes de teste ainda não têm assinatura de distribuição. Se o sistema exigir assinatura, aguarde a versão assinada.
2. Abra o Pata na sua sessão gráfica. No Linux, habilite o suporte a ícones de bandeja do ambiente gráfico e permita a execução do AppImage nas propriedades do arquivo. No macOS, confira Acessibilidade e Gravação de Tela. O atalho global pode estar indisponível em alguns ambientes, especialmente Wayland.
3. No Texugueiro local, importe o [plugin Pata](https://github.com/luizgdemarchi/ai-browser-agent/tree/9392ccd73af1bd4c248eaaa01f5295a48ef84a1b/integrations/texugueiro) em Extensões. O cliente precisa encontrar Node.js no PATH e compartilhar a pasta pessoal da sessão que executa a bandeja. Em contas isoladas ou outro computador, veja o modo remoto abaixo.
4. Na bandeja, habilite **Tela, mouse e teclado** por dez minutos. Abra uma conversa e peça “Abra a Calculadora, faça 6 × 7 e leia o resultado”. Confira 42 na tela. Para usar o Chrome, autorize **Perfis do Chrome**, baixe o artefato **Pata-Chrome** da [integração contínua](https://github.com/luizgdemarchi/ai-browser-agent/actions/workflows/ci.yml), extraia e pareie a extensão em cada perfil e peça para listar os códigos antes de escolher.
5. Use **Parar tudo** ou Ctrl+Shift+F12 (⌘+Shift+F12 no Mac, quando o atalho aparecer no menu). A pausa fecha as conexões gerenciadas. Reabra a conversa se o cliente não reconectar. Ações já concluídas não são desfeitas.

A permissão vale para todos os clientes conectados ao mesmo canal. Não use em uma conta de sistema compartilhada com pessoas sem autorização. Durante o acesso ao desktop a IA consegue interagir com janelas visíveis, inclusive o navegador. A lista de domínios da extensão vale apenas para suas próprias ferramentas. **Desative as integrações diretas antigas** para que nenhum outro servidor de automação continue funcionando fora da bandeja.

O histórico em `~/.pata/history.json` guarda até 100 registros de horários, canais e nomes de ferramentas solicitadas, sem argumentos ou imagens. O menu mostra os 15 últimos. Use **Limpar histórico** para apagar o arquivo. A abertura de um canal não indica que uma ação foi concluída.

## Usar a partir de outra máquina

O [plugin Pata remoto](https://github.com/luizgdemarchi/ai-browser-agent/tree/9392ccd73af1bd4c248eaaa01f5295a48ef84a1b/integrations/texugueiro-ssh) usa OpenSSH. Requer uma conexão privada já autorizada até o PC e uma chave dedicada. O Pata não altera o servidor SSH, não abre portas públicas e não aceita senhas interativas. Não compartilhe a chave privada no chat.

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

Importe o plugin remoto e autorize **SSH · Controle do computador** ou **SSH · Perfis do Chrome** na bandeja do destino. A autorização local comum não libera clientes remotos. Para revogar, interrompa a sessão e remova a chave dedicada do servidor. Não use um login SSH irrestrito como substituto.

## Distribuição

A execução de desenvolvimento cria pacotes experimentais sem atualização automática. O fluxo de tags exige assinatura para Windows e macOS e publica os instaladores e metadados separados por arquitetura. Configure os certificados do editor e senhas no ambiente protegido de lançamento (`WIN_CSC_LINK`, `WIN_CSC_PASSWORD`, `MAC_CSC_LINK`, `MAC_CSC_PASSWORD`). A notarização Apple ainda precisa de validação do editor.

Nos pacotes de lançamento, o atualizador procura novas versões ao iniciar e a cada seis horas, baixa em segundo plano, interrompe o controle e pergunta antes de reiniciar. A distribuição estável depende da publicação desses pacotes. Não foi validada uma atualização entre duas versões assinadas.
