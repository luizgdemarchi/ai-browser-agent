# Perfil e controle da aba

## Brief

Assunto — dois perfis do Chrome conectados.
Público — quem trabalha no Chrome enquanto a IA usa outras abas.
Função — reconhecer o perfil local e saber quando a IA parou.

## Aparência

Manter ui.css e seu tema escuro. No tema claro usar fundo #f4f5f2, superfície #ffffff, texto #1e2225, texto secundário #5b6368, controle ligado #e8a317 e erro #c0392b. Usar system-ui com Segoe UI de reserva. Título 15 px/600, corpo 13 px/400, código 13 px/600. Linhas abaixo de 80 caracteres.

## Popup

Alinhar à esquerda no popup atual de 300 px. Mostrar primeiro a identidade local junto ao nome da extensão. Preservar controles existentes.

```
AI Browser Agent
Este perfil  P7K2
[ Ligado                  ]
Conectado
1 aba pausada
[ demais controles atuais ]
```

## Conversa

Usar texto nativo do cliente, alinhado à esquerda. Mostrar o destino antes da ação. Estados independentes ilustrados abaixo.

```
P7K2 e J4M8 estão conectados.
Qual perfil devo usar? Veja o código no popup.

P7K2 · Aba de pesquisa pausada porque você a abriu.
Saia da aba e diga “retomar” quando quiser continuar.

P7K2 · A captura precisa mostrar a aba de pesquisa.
Posso trazê-la para a frente só para esta captura?
```

## Princípios e revisão

- O mesmo código curto no popup e na conversa é o destaque que permite distinguir contas sem expor e-mails. Não é uma credencial.
- Preservar o botão de ligar e desligar. Pausa de aba não desliga o perfil. Ocultar a contagem quando zero.
- Dizer “Conectando…”, “Conectado”, “Desligado” ou “Conexão perdida. Verifique o servidor local.” conforme o estado. Sem perfis, orientar a ligar a extensão.
- Evitar painel novo, cartões repetidos e animações. A escolha ocorre na conversa. Preservar teclado, contraste e leitura em 320 px.
