# pata-desktop no Texugueiro

## Usar no próprio computador

Para o pata-desktop no Windows, siga o [guia de instalação e pareamento da Beta 4](pareamento.md). Essa versão libera o controle do desktop local somente após o primeiro pareamento. Use **Revogar acesso local** antes de trocar o plugin.

O controle do desktop pode interagir com todas as janelas visíveis, inclusive o navegador. A lista de domínios da extensão vale apenas para as ferramentas da extensão. Desative servidores diretos antigos que funcionem fora da bandeja. **Parar tudo** interrompe as conexões gerenciadas e não desfaz ações já executadas.

O histórico em `~/.pata/history.json` guarda até 100 registros de horários, canais e nomes de ferramentas solicitadas, sem argumentos ou imagens. O menu mostra os 15 últimos. Use **Limpar histórico** para apagar o arquivo. A abertura de um canal não indica que uma ação foi concluída.

## Usar a partir de outra máquina

O [plugin pata-desktop remoto](https://github.com/luizgdemarchi/pata-desktop/tree/pata-local-0.3.0-beta.4/integrations/texugueiro-ssh) usa OpenSSH. Requer uma conexão privada já autorizada até o PC e uma chave dedicada. O pata-desktop não altera o servidor SSH, não abre portas públicas e não aceita senhas interativas. Não compartilhe a chave privada no chat.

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

Importe o plugin remoto, inicie uma conexão e confira o código de pareamento SSH conforme o [guia](pareamento.md). Abra outra conversa e autorize **SSH · Controle do computador** ou **SSH · Perfis do Chrome** na bandeja do destino. A autorização local comum não libera clientes remotos. Para revogar, use **Revogar acesso SSH** e remova a chave dedicada do servidor. Não use um login SSH irrestrito como substituto.

## Distribuição

A execução de desenvolvimento cria pacotes experimentais sem atualização automática. O fluxo de tags exige assinatura para Windows e macOS e publica os instaladores e metadados separados por arquitetura. Configure os certificados do editor e senhas no ambiente protegido de lançamento (`WIN_CSC_LINK`, `WIN_CSC_PASSWORD`, `MAC_CSC_LINK`, `MAC_CSC_PASSWORD`). A notarização Apple ainda precisa de validação do editor.

Nos pacotes de lançamento, o atualizador procura novas versões ao iniciar e a cada seis horas, baixa em segundo plano, interrompe o controle e pergunta antes de reiniciar. A distribuição estável depende da publicação desses pacotes. Não foi validada uma atualização entre duas versões assinadas.
