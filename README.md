# Loja Pix — pagamento via Pix (Juntos Se Faz e Pagsmile, em sandbox)

Mini loja de produtos digitais (e-book, mini-curso e mentoria) em que o cliente escolhe um produto, preenche seus dados e paga com **Pix**. O pagamento é criado e acompanhado por uma API própria integrada ao **gateway da Juntos Se Faz (staging)**, com adaptador alternativo para o **sandbox da Pagsmile**. Nenhum dinheiro real é movimentado.

Projeto desenvolvido como desafio técnico de Desenvolvedor Full Stack Júnior.

## Objetivo da aplicação

Demonstrar um fluxo completo e simples de pagamento: front-end → API → gateway → webhook → banco de dados, com validação, tratamento de erros e boas práticas de segurança.

## Gateway escolhido

**Juntos Se Faz** (staging: `https://www.juntosefaz.com.br/gateway/api/v1`), método **Pix**.
Documentação usada: <https://www.juntosefaz.com.br/gateway/docs>.

A aplicação usa um adaptador por gateway (`src/gateway/`), então também há suporte à **Pagsmile** (sandbox `https://gateway-test.pagsmile.com`, docs: <https://docs.pagsmile.com/payin/submit-a-payin/brazil/pix>) e a um gateway **simulado** (`mock`). Escolha com a variável `GATEWAY`. A Pagsmile exige contato com o time comercial para obter credenciais; o staging da Juntos Se Faz tem cadastro direto.

## Tecnologias

| Camada | Tecnologia |
|---|---|
| Back-end | Node.js 22 (ESM), Express 4 |
| Banco de dados | SQLite (módulo nativo `node:sqlite`) |
| Front-end | HTML, CSS e JavaScript puro (sem build), responsivo e acessível |
| Segurança | `helmet` (CSP), `express-rate-limit`, validação própria, HMAC-SHA256 no webhook |
| Testes | `node:test` (runner nativo do Node) |
| Infra | Docker e Docker Compose |
| Outras libs | `dotenv`, `qrcode` (QR Code no modo simulado) |

## Como executar localmente

Pré-requisito: **Node.js 22.13 ou superior**.

```bash
git clone https://github.com/BrenoSilveiraLeal/loja-pix-pagsmile.git
cd loja-pix-pagsmile
npm install
cp .env.example .env     # edite se for usar o sandbox real
npm start                # http://localhost:3000
```

Por padrão `GATEWAY=mock`: o gateway é **simulado**, não exige credenciais e mostra um botão "Simular pagamento aprovado" para você ver o fluxo completo (pendente → pago).

### Usando o staging da Juntos Se Faz

1. Crie uma conta em <https://www.juntosefaz.com.br/gateway/conta?tab=cadastro> e copie o token de staging.
2. No `.env`:
   ```env
   GATEWAY=juntosefaz
   JUNTOSEFAZ_TOKEN=seu_token
   ```
3. `npm start`, escolha um produto e gere o Pix.

### Usando o sandbox real da Pagsmile

1. Crie uma conta de testes na Pagsmile e obtenha `app_id` e `security_key` do sandbox.
2. No `.env`:
   ```env
   GATEWAY=pagsmile
   PAGSMILE_APP_ID=seu_app_id
   PAGSMILE_SECURITY_KEY=sua_security_key
   PUBLIC_BASE_URL=https://sua-url-publica
   ```
3. Para receber o webhook localmente, exponha a porta com um túnel (ngrok, cloudflared) e use a URL do túnel em `PUBLIC_BASE_URL`. Sem webhook a tela continua funcionando: ela consulta o gateway a cada 5 s (`/trade/query`).

### Docker

```bash
cp .env.example .env
docker compose up --build
```

### Testes

```bash
npm test
```

São 29 testes: validação, adaptadores dos gateways (payload, autenticação, erros, assinatura do webhook) e a API de ponta a ponta (criação, validação, falha do gateway, webhook, segurança).

## Variáveis de ambiente

Veja `.env.example`. Nunca versione o `.env`.

| Variável | Descrição | Padrão |
|---|---|---|
| `PORT` | Porta HTTP | `3000` |
| `DATABASE_PATH` | Arquivo SQLite | `./data/loja.db` |
| `PUBLIC_BASE_URL` | URL pública, usada no `notify_url` | `http://localhost:3000` |
| `GATEWAY` | `juntosefaz`, `pagsmile` ou `mock` | `mock` |
| `JUNTOSEFAZ_BASE_URL` | URL base do staging | `https://www.juntosefaz.com.br/gateway/api/v1` |
| `JUNTOSEFAZ_TOKEN` | Token de staging (obrigatório com `juntosefaz`) | — |
| `PAGSMILE_BASE_URL` | URL base do sandbox | `https://gateway-test.pagsmile.com` |
| `PAGSMILE_APP_ID` | App ID (obrigatório com `pagsmile`) | — |
| `PAGSMILE_SECURITY_KEY` | Chave de segurança (obrigatória com `pagsmile`) | — |
| `PAGSMILE_WEBHOOK_SECRET` | Chave de validação do webhook; se vazia usa a security key | — |
| `WEBHOOK_TOLERANCE_SECONDS` | Tolerância do timestamp da assinatura | `900` |
| `TRUST_PROXY` | Nº de proxies confiáveis (rate limit com IP real) | `0` |

## Como a integração com a Juntos Se Faz funciona

1. **Criar pagamento** — `POST /api/payments` valida os dados, grava o pedido como `pending` e chama `POST {base}/payments` com `amount`, `currency: BRL`, `method: pix`, `reference` (nosso ID do pedido) e `description`. A autenticação é `Authorization: Bearer <token>`. A resposta traz `id` e o `pix_code`, que a aplicação transforma em QR Code e exibe com o botão de copia e cola. O CPF não é enviado ao gateway.
2. **Consultar pagamento** — a API própria (`GET /api/payments/:id`) consulta o banco local. A documentação do staging informa que as operações são simuladas e **sem persistência**, então consultar o gateway não devolve o pagamento criado; por isso o estado do pedido é mantido localmente.
3. **Status** — `pending`, `approved`, `declined` e `failed` do gateway são mapeados para `pending`, `paid` e `failed`. Como o `pix_code` do staging não pode ser pago de verdade, o botão "Simular pagamento aprovado" altera apenas o banco local.
4. **Webhook** — o staging não documenta webhooks de entrada, então essa rota fica ativa apenas para a Pagsmile.

## Como a integração com a Pagsmile funciona

1. **Criar pagamento** — `POST /api/payments` valida os dados, grava o pedido como `pending` e chama `POST {base}/trade/pay` com `method: PIX`, `order_amount`, `out_trade_no` (nosso ID), `notify_url` e dados do cliente. A autenticação é `Authorization: Basic base64(app_id:security_key)`. A resposta traz `trade_no`, `qr_code` (copia e cola) e `qr_code_img`, que são salvos e exibidos ao usuário.
2. **Consultar pagamento** — `GET /api/payments/:id?refresh=1` chama `POST {base}/trade/query` e sincroniza o status. O front usa isso para atualizar a tela a cada 5 s.
3. **Webhook** — `POST /api/webhooks/pagsmile` recebe a notificação (IPN). A assinatura do header `Pagsmile-Signature: t=<unix>,v2=<hmac>` é validada com HMAC-SHA256 sobre o **corpo bruto** e comparada em tempo constante; o timestamp precisa estar dentro da tolerância. O valor informado precisa bater com o do pedido. A resposta é `success` (HTTP 200), como a Pagsmile exige, para evitar reenvios.
4. **Status** — os status da Pagsmile (`PROCESSING`, `SUCCESS`, `REFUSED`, `EXPIRED`…) são mapeados para `pending`, `paid`, `failed`, `expired` e `refunded`. Um pagamento `paid` nunca volta para outro estado, exceto reembolso.

## Principais funcionalidades

- Catálogo de produtos com preço definido **no servidor** (o cliente não consegue alterar o valor).
- Formulário com máscara e validação de CPF (dígitos verificadores), nome e e-mail.
- Geração de Pix com QR Code e código copia e cola.
- Status do pagamento atualizado automaticamente na tela.
- Histórico de pedidos do navegador.
- Feedback visual de erros (campo a campo e erros gerais) e estados de carregamento.
- Webhook com assinatura verificada e registro dos eventos recebidos.
- Gateway simulado para desenvolvimento sem credenciais.

## Segurança

- Credenciais apenas em variáveis de ambiente; `.env` ignorado pelo Git e `.env.example` sem segredos.
- CPF completo **não é armazenado** (somente os 4 últimos dígitos); é enviado ao gateway apenas durante a criação.
- Consultas SQL parametrizadas; saída no front usa `textContent` (sem `innerHTML`).
- CSP restritiva, demais cabeçalhos via `helmet`, limite de tamanho do corpo e rate limit na criação de pagamentos.
- Erros do gateway são registrados no servidor e o usuário recebe mensagem genérica.
- A rota de simulação só existe com `GATEWAY=mock`.

## Estrutura

```
src/
  app.js            rotas, middlewares e tratamento de erros
  config.js         leitura e validação das variáveis de ambiente
  db.js             schema SQLite e repositório
  validation.js     validação de entrada (CPF, e-mail, nome)
  products.js       catálogo
  gateway/          adaptadores: juntosefaz.js, pagsmile.js e mock.js (simulado)
public/             front-end (HTML, CSS, JS)
test/               testes automatizados
```

## Limitações conhecidas

- Os adaptadores seguem a documentação pública de cada gateway e são cobertos por testes automatizados com respostas simuladas. **Eles não foram exercitados contra os ambientes reais durante o desenvolvimento por falta de credenciais**; ao configurar `GATEWAY=juntosefaz` ou `GATEWAY=pagsmile` valide o primeiro pagamento no seu ambiente.
- No staging da Juntos Se Faz o Pix não é pagável e as consultas não persistem; o fluxo de pagamento concluído usa a simulação local.
- Não há autenticação de usuários: o acesso a um pedido depende do ID (UUID) não adivinhável.
- Apenas Pix (cartão e boleto ficaram fora do escopo).

## Utilização de inteligência artificial

- **Ferramenta:** Claude (Anthropic).
- **Etapas:** implementação, testes automatizados e documentação.
- **Partes feitas com auxílio de IA:** a maior parte do código (API, adaptadores dos gateways, front-end e testes) e este README.
- **Finalidade:** ganhar velocidade e padronizar boas práticas de validação, segurança e testes.
- **Revisão e validação:** os 29 testes automatizados passam (`npm test`) e o fluxo foi executado localmente.

## Link da aplicação hospedada

Não há deploy publicado.
