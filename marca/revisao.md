## Revisão — Pata Toca — 2026-12-26

A segunda leitura independente aprovou a composição nas [12 capturas](capturas/voz/folha.png). A máscara, a tipografia condensada e a parada fixa identificam a janela em ambos os temas.

| Sev | Onde | Achado | Correção | Estado |
|---|---|---|---|---|
| P1 | Local | Exemplos pareciam botões e repetiam a parada | Dois exemplos em texto e lista recolhida | Resolvido |
| P1 | Agente | O aviso sugeria espera durante a escuta | Texto condicional sobre a pausa durante execução | Resolvido |
| P1 | Ambos | Permissão de mouse e teclado pouco clara | Mostrar autorização local separada da escuta | Resolvido |
| P2 | Local estreito | Instrução de saída abaixo da dobra | Saída antes dos exemplos | Resolvido |

### Verificação mecânica

As definições de DESIGN.md e tokens.css coincidem. O painel carregou no Chromium com a fonte local e sem estouro horizontal em 320, 390 e 414 px nos dois temas e modos. O teste simulou a janela e o canal de mensagens do Electron. A parada chegou ao receptor nas 12 combinações. Em 320 px, nos dois temas, o teste de conversa passou pela execução, abriu o histórico por teclado, conferiu o limite de oito respostas, rolou o conteúdo e acionou a parada com Enter.

A suíte registrou 251 testes aprovados e três ignorados. A verificação de tipos passou. Os arquivos ICO e ICNS foram identificados localmente. A aparência nos sistemas nativos, o empacotamento e o áudio físico aguardam validação.
