# Assistentes de IA

Um assistente pode consultar as suas finanças num servidor CA Planner: saldos, transações,
gastos por categoria, planejamento, fluxo de caixa e próximos pagamentos. Só leitura; nada é
alterado. O app autônomo ainda não atende assistentes.

## Antes

- **O que o assistente lê vai para a empresa que o opera.** Quem não quer isso não cria chave.
- Descrições de lançamentos são escritas por terceiros e podem trazer texto feito para enganar
  o assistente. Evite juntar, na mesma conversa, ferramentas que enviam e-mail ou acessam a
  internet.
- O computador do assistente precisa alcançar o servidor, pela rede de casa, por VPN ou por
  HTTPS. Os assistentes que rodam na nuvem (Claude na web e no celular) não alcançam um endereço
  de casa.

## Criar a chave

1. Um administrador liga o acesso em **Configurações › Assistentes de IA**.
2. Cada pessoa cria ali uma chave para cada assistente, com nome e validade (90 dias, se não
   mudar). A chave aparece uma vez, com as instruções prontas para copiar.

## Claude Desktop

Vale para Windows, macOS e Linux, sem instalar mais nada.

1. Baixe `CA-Planner.mcpb` da [última release](https://github.com/fraviofii/ca-planner/releases/latest).
2. No Claude Desktop, vá em **Configurações › Extensões › Configurações avançadas › Instalar
   extensão** e escolha o arquivo.
3. Informe o endereço do servidor, o mesmo que você abre no navegador, e a chave.
4. Numa conversa nova, pergunte: "quanto gastei com supermercado no mês passado?".

O Claude Desktop guarda a chave no cofre de senhas do sistema. Ao trocar de chave, mude só a
configuração da extensão. A extensão não se atualiza sozinha: para atualizar, instale a nova por
cima.

## Claude Code

Não precisa da extensão. Rode o comando que a página mostra:

```bash
claude mcp add --scope user --transport http ca-planner http://192.168.0.10:3000/api/mcp \
  --header "Authorization: Bearer caplanner_…"
```

O Claude Code guarda a chave sem cifra na configuração dele, e o comando fica no histórico do
terminal.

## Se algo não vai bem

O assistente repete a explicação da extensão ou do servidor. As mais comuns:

| Mensagem | O que fazer |
|---|---|
| Sem conexão com … | Ligar a VPN; conferir se o servidor está no ar |
| Chave inválida, vencida ou revogada | Criar outra em Configurações › Assistentes de IA |
| O acesso de assistentes de IA está desligado | Pedir a um administrador que ligue |
| Este servidor não atende assistentes de IA | Conferir o endereço; atualizar o servidor para a 0.3.0 ou mais nova |
| Este endereço é da internet e não usa https | Usar o endereço `https`: em `http`, só rede de casa ou VPN |
| Pedidos demais | Esperar alguns minutos: são 300 a cada 15 minutos, por chave |

## Segurança

- A chave viaja em cada pedido: use VPN ou HTTPS.
- Revogar vale no pedido seguinte. Trocar a senha, desativar a conta ou restaurar um backup
  apaga as chaves; desligar o acesso só as suspende.
- O registro bruto do banco, os números de conta e os ids da Pluggy não são enviados.
