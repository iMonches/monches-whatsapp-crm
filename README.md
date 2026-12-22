# Monches WhatsApp CRM

Plataforma SaaS multiempresa de atendimento no WhatsApp com IA NVIDIA, treinamento da IA, CRM/Kanban, automações, operadores, relatórios e configurações. Interface própria em React + TypeScript + Tailwind, com tema escuro grafite/preto e detalhes verdes, responsiva e com experiência mobile dedicada.

> **Importante:** o projeto foi construído do zero neste repositório. As credenciais externas (NVIDIA, WhatsApp Cloud API/Meta e SMTP) **não** estão incluídas. O que depende delas está descrito abaixo com honestidade, incluindo o que foi e o que não foi validado.

## Sumário

- [Funcionalidades](#funcionalidades)
- [Arquitetura e decisões técnicas](#arquitetura-e-decisões-técnicas)
- [Como rodar localmente](#como-rodar-localmente)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Primeiro acesso e credenciais iniciais](#primeiro-acesso-e-credenciais-iniciais)
- [Integrações externas](#integrações-externas)
- [Segurança e multiempresa](#segurança-e-multiempresa)
- [Deploy no Render](#deploy-no-render)
- [Testes realizados e limitações](#testes-realizados-e-limitações)
- [Estrutura do projeto](#estrutura-do-projeto)

## Funcionalidades

- **Acesso e segurança:** login com hash bcrypt (custo 12), sessão em cookie `HttpOnly` (`monches_session`), token de sessão aleatório armazenado só como HMAC-SHA256, recuperação de senha com token de uso único, convite de operadores, logout, limite de tentativas de login (5 tentativas por 15 minutos), troca obrigatória da senha inicial no primeiro acesso, registro de nova empresa (onboarding) e troca de empresa para quem participa de mais de uma.
- **Visão geral:** indicadores calculados do banco (conversas, abertas, aguardando humano, atendidas pela IA, transferidas, clientes, operadores online, tempo médio de resposta, resolução automática, finalizadas), gráficos de 14 dias e listas de conversas recentes, agente de IA e canais WhatsApp.
- **WhatsApp real:**
  - **QR Code (Baileys 7.2.3):** múltiplos números por empresa, geração de QR Code real, status (aguardando leitura, conectando, conectado, reconectando, desconectado, erro), reconexão, desconexão manual, exclusão, pausa da IA por número. Sessões persistidas em `data/baileys/{instanceId}`.
  - **API oficial (WhatsApp Cloud API / Meta):** cadastro com `phone_number_id`, `waba_id`, token de acesso, App Secret e verify token; validação das credenciais na Graph API antes de salvar; envio de texto e mídia; webhook em `POST /api/webhooks/whatsapp` com verificação `GET` e validação de assinatura `X-Hub-Signature-256`.
  - **Nunca finge conexão:** envio sem número conectado retorna erro explícito e não grava mensagem falsa no histórico. Credenciais inválidas da API oficial são rejeitadas.
- **Conversas (Inbox):** filtros (todas, não lidas, em atendimento, aguardando, com IA, comigo, finalizadas, importantes, por categoria), busca, lista em tempo real via SSE, histórico com texto e mídias (imagem, vídeo, áudio, documento, figurinha) com download autenticado, respostas rápidas, emojis, anexos de até 25 MB, resposta citada, marcar como importante, etiquetas, categorias, notas internas, assumir atendimento, transferir para operador, devolver para a IA, finalizar e reabrir. O envio manual durante atendimento da IA assume a conversa e bloqueia a IA. Responder conversa sem responsável também atribui a conversa ao operador.
- **Inteligência artificial (NVIDIA):** endpoint compatível com OpenAI (`/chat/completions`), configuração de URL, modelo, chave, temperatura, prompt de sistema, instruções ativas, palavras-chave de transferência, ativação e resposta automática. A chave é cifrada com AES-256-GCM. Respostas são pedidas em JSON (`reply`, `handoff`, `handoff_reason`, `intent`, `summary`). A IA recebe RAG lexical apenas de conhecimentos com status **aprovado**. Sem chave, a IA não responde e a conversa vai para a fila humana com nota e notificação de “IA indisponível”.
- **Treinamento da IA (separado das conversas reais):** base de conhecimento com aprovação (pendente, aprovada, rejeitada), criação pelo administrador já aprovada, criação por supervisor/operador como pendente, edição, filtros, importação de `.txt`, `.md`, `.csv` e `.json` (até 800 KB) e sessões de simulador com histórico e correção de respostas. O simulador usa o mesmo agente e a mesma base aprovada; quando o operador corrige uma resposta, ela entra na base como pendente de aprovação.
- **Contatos e CRM:** contatos criados manualmente ou automaticamente na primeira mensagem, busca, ficha com empresa, e-mail, tags, notas, conversas e oportunidades; observações internas; exclusão bloqueada quando há histórico. Kanban comercial com as colunas **Novo contato, Primeiro atendimento, Interessado, Orçamento enviado, Em negociação, Fechado e Perdido**, arrastar e soltar no desktop, seletor de etapa no celular, valor da oportunidade, status ganho/perdido automático pela etapa (Fechado/Perdido) e reabertura ao voltar para outra etapa.
- **Categorias:** categorias padrão criadas por empresa (Novos clientes, Interessados, Orçamentos, Negociação, Fechamento, Pós-venda), criação, edição, cor, exclusão com realocação das conversas.
- **Operadores e permissões:** papéis `owner`, `admin`, `supervisor`, `operator` com permissões ajustáveis (14 permissões granulares), validação sempre no servidor, criação com senha temporária ou convite por link, redefinição de senha, ativar/desativar, remover da empresa (e excluir a conta se não pertencer a outra empresa). Proteções contra auto-remoção, auto-rebaixamento e remoção do último proprietário.
- **Automações:** gatilhos (mensagem recebida, palavra-chave, fora do horário comercial, pedido de atendimento humano, conversa finalizada, novo contato), condições (palavras-chave com normalização de acentos, qualquer/todas, categoria, status, importância, palavra-chave no texto) e ações (mover para categoria, adicionar etiqueta, adicionar tag ao contato, marcar como importante, alterar status, acompanhamento sem resposta com envio real após N minutos, notificação interna, atribuir a operador). Histórico de execuções e proteção contra duplicidade de acompanhamentos. Acompanhamentos são cancelados se o cliente ou um atendente responder antes, e falham de forma explícita se o WhatsApp não estiver conectado.
- **Relatórios:** período configurável (7, 15, 30 dias ou personalizado), filtros por número e categoria, totais de conversas, finalizadas, resolvidas pela IA, transferidas, tempo médio de resposta, taxa de resolução automática, contatos novos, mensagens, oportunidades, ganhas/perdidas, valores em aberto/ganhos, taxa de conversão, séries diárias, desempenho por operador, distribuição por categoria e por número, exportação CSV.
- **Configurações:** dados da empresa, fuso horário (validado), horário comercial por dia com intervalo de almoço, feriados, mensagem fora do horário, respostas rápidas, perfil (nome e senha), notificações internas e do navegador, logs de auditoria e status das integrações.
- **Tempo real e notificações:** SSE em `/api/events` (mensagens, atualizações de conversa, status/QR do WhatsApp, notificações, contatos, categorias, pipeline e automações). Toasts e notificações do navegador enquanto a aba está aberta; service worker mínimo e manifesto para instalação como PWA.

## Arquitetura e decisões técnicas

```
Navegador (React + Vite + Tailwind + Recharts + Lucide)
        │  HTTPS / SSE
Servidor Node.js (Express + TypeScript, executado com tsx)
   ├── Autenticação, sessões, permissões, auditoria, convites
   ├── Rotas REST /api/*
   ├── Motor de IA (NVIDIA OpenAI-compatible + RAG lexical)
   ├── Motor de automações e acompanhamentos agendados
   ├── Adaptador WhatsApp QR (Baileys) e Cloud API (Meta)
   ├── Upload/download autenticado de mídias
   └── SQLite persistente (node:sqlite, WAL) em data/monches.db
```

- **Banco SQLite + backup no Supabase Storage:** o banco de trabalho é o SQLite nativo do Node (`node:sqlite`, `DatabaseSync`, modo WAL), com chaves estrangeiras ativadas, transações e filtro obrigatório por `org_id` em todas as consultas de tenant. Como o Render gratuito apaga o disco a cada deploy, um backup automático (`server/backup.ts`) envia o banco, os arquivos enviados e as sessões do WhatsApp para um bucket privado do Supabase Storage e restaura tudo quando o servidor inicia com o disco vazio. Veja [Backup automático no Supabase Storage](#backup-automático-no-supabase-storage).
- **Banco de dados:** schema criado automaticamente na inicialização (`server/db.ts`) com tabelas para empresas, usuários, membros, sessões, convites, tokens de redefinição, WhatsApp, contatos, categorias, conversas, etiquetas, atribuições, mensagens, anexos, agente IA, instruções, base de conhecimento, aprovações, sessões/exemplos de treinamento, automações, execuções, horários, feriados, funil, oportunidades, notas internas, notificações, auditoria, configurações e respostas rápidas.
- **Por que SQLite e não Postgres/Supabase:** escolha pragmática para o ambiente atual (um único processo, disco persistente). Para escala horizontal em vários servidores, seria necessário migrar para Postgres/Supabase e um armazenamento de sessões/filas compartilhado.
- **Backend em TypeScript ESM:** imports relativos com `.js`, tipos do Node e do Express; `tsx` executa em desenvolvimento e produção.
- **Frontend:** React 18, React Router 6, Tailwind CSS 3, componentes próprios no estilo shadcn/ui (`src/components/ui.tsx`), `lucide-react`, `recharts`. Tema escuro com fonte Plus Jakarta Sans (títulos) e Inter (texto). Sidebar no desktop, barra superior com menu lateral no mobile, e a tela de conversas tem lista e chat em “páginas” no celular.
- **Tempo real:** Server-Sent Events em vez de WebSocket, por simplicidade e compatibilidade com proxies HTTP. O EventSource reabre automaticamente.
- **Validação:** `zod` nas rotas críticas e validações manuais; erros padronizados `{ error }`. Interface com estados de carregamento, vazio, erro com “Tentar novamente” e confirmações para ações destrutivas.

## Como rodar localmente

Pré-requisitos: **Node.js 22.5 ou superior** (recomendado Node 24; `node:sqlite` está estável no Node 24 e experimental no Node 22) e npm.

```bash
npm install
cp .env.example .env    # ajuste APP_SECRET, APP_URL etc. (ou exporte as variáveis)
npm run dev             # API em http://localhost:3000 + Vite em http://localhost:5173
```

- Em desenvolvimento, acesse `http://localhost:5173` (o Vite faz proxy de `/api` para a porta 3000). A API também responde em `http://localhost:3000`.
- Build de produção e execução local do pacote final:

```bash
npm run build           # typecheck (frontend + servidor) + vite build
APP_SECRET="use-um-segredo-longo-e-aleatorio" APP_URL="http://localhost:3000" npm start
# aplicação completa em http://localhost:3000
```

- `npm run start:dev` executa o servidor com `tsx` sem forçar `NODE_ENV=production` (útil para ver o link de recuperação de senha no modo de desenvolvimento).
- **Atenção:** `npm run build` já executa `npm run typecheck` (frontend e servidor). O build avisa que o bundle principal passa de 500 kB; é apenas um alerta de tamanho, não um erro.

### Scripts

| Script | O que faz |
| --- | --- |
| `npm run dev` | API (`tsx watch server/index.ts`) + Vite em paralelo |
| `npm run dev:api` | Só a API, com recarga automática |
| `npm run dev:web` | Só o Vite |
| `npm run typecheck` | `tsc --noEmit` no frontend e no servidor |
| `npm run build` | Typecheck + build do frontend para `dist/` |
| `npm start` | Produção: `NODE_ENV=production tsx server/index.ts`, servindo `dist/` e a API em `PORT` |
| `npm run start:dev` | Servidor sem `NODE_ENV=production` |

### Reset do banco em desenvolvimento

O banco fica em `$DATA_DIR/monches.db` (padrão `./data`). Parar o servidor, apagar `data/` e iniciar de novo recria o schema e o administrador inicial. **Isso apaga todos os dados.** Em produção, faça backup de `data/` antes de qualquer atualização.

## Variáveis de ambiente

Copie `.env.example` como referência. O servidor lê as variáveis do processo (não há carregamento automático de `.env` embutido; use seu gerenciador de processos, `export`, Docker, Render ou `node --env-file`).

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `PORT` | não (padrão `3000`) | Porta HTTP do servidor. |
| `NODE_ENV` | não | Use `production` em produção. Ativa cookie `Secure`, exige `APP_SECRET` com 16+ caracteres, ativa CSP e desativa link de reset exibido em desenvolvimento. |
| `APP_SECRET` | **sim em produção** | Segredo para assinar sessões e derivar a chave de criptografia AES-256-GCM das credenciais externas. Use um valor longo e aleatório. Trocar o segredo invalida sessões e torna ilegíveis as chaves já cifradas. |
| `APP_URL` | recomendado | URL pública da aplicação (ex.: `https://crm.seudominio.com`). Usada em links de convite/redefinição e na checagem de origem (CSRF) em produção. |
| `DATA_DIR` | não (padrão `./data`) | Pasta do banco SQLite, sessões do Baileys e uploads. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | não | Envio de e-mails de recuperação de senha. `SMTP_HOST` e `SMTP_FROM` são suficientes para ativar o SMTP; porta 465 usa TLS. Sem SMTP em produção, a recuperação de senha responde 503. |
| `NVIDIA_API_KEY` | não | Chave NVIDIA opcional como padrão para novas empresas. Também pode ser cadastrada pela interface em **Inteligência artificial** (recomendado; fica cifrada no banco). |
| `NVIDIA_BASE_URL` | não | Padrão `https://integrate.api.nvidia.com/v1`. |
| `NVIDIA_MODEL` | não | Padrão `nvidia/nemotron-3.5-super-vl-120b-a12b`. |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | não | Verify token padrão para webhooks da API oficial quando a instância não define um. |
| `SUPABASE_URL` | não | URL do projeto Supabase (ex.: `https://xxxx.supabase.co`). Ativa o backup automático junto com a chave abaixo. |
| `SUPABASE_SERVICE_ROLE_KEY` | não | Chave `service_role` do Supabase, usada só no servidor para gravar no bucket privado. Nunca vai para o frontend. |
| `SUPABASE_BUCKET` | não (padrão `monches-backups`) | Nome do bucket privado. É criado automaticamente se não existir. |

## Primeiro acesso e credenciais iniciais

Na primeira inicialização, o sistema cria automaticamente:

- Empresa **Monches**, com categorias, funil, agente de IA, horário comercial padrão e configurações.
- Usuário administrador principal: **usuário `monches`**, **senha `7102`**.

No primeiro login, a plataforma mostra obrigatoriamente a tela **“Defina uma nova senha”** antes de liberar o app. A nova senha precisa ter no mínimo 8 caracteres, letras e números, e ser diferente da senha inicial. A senha inicial não é exibida na interface nem fica em texto no banco (é armazenada como hash bcrypt). Troque-a imediatamente após o primeiro acesso.

Para criar outra empresa, use **“Criar conta da empresa”** na tela de login ou o menu **Empresas** (visível apenas para o administrador principal da plataforma). Cada empresa nova recebe o próprio conjunto de categorias, funil, agente e configurações.

## Integrações externas

Nenhuma chave real está incluída no repositório. As integrações abaixo são configuradas pela interface ou por variáveis de ambiente.

### NVIDIA (IA)

1. Acesse **Inteligência artificial** com um perfil com permissão `ai.manage`.
2. Informe a chave de API da NVIDIA (formato `nvapi-...`), URL base (padrão `https://integrate.api.nvidia.com/v1`) e modelo (padrão `nvidia/nemotron-3.5-super-vl-120b-a12b`).
3. Clique em **Testar conexão** — o teste faz uma chamada real ao endpoint `/chat/completions` e só confirma sucesso se a API responder.
4. Salve. A chave é cifrada com AES-256-GCM (chave derivada de `APP_SECRET`) e nunca aparece de volta na interface; apenas o indicador “chave configurada” e a origem (banco ou ambiente).
5. Ajuste prompt de sistema, instruções, palavras-chave de transferência e a base de conhecimento aprovada.

Comportamento sem chave ou com agente inativo: a IA não tenta inventar resposta. Novas conversas de clientes vão para a fila **Aguardando** com modo humano, uma nota interna explica o motivo e o administrador recebe uma notificação de “IA indisponível”. Se a chamada à NVIDIA falhar em produção, ocorre o mesmo com registro da falha na conversa.

### WhatsApp por QR Code (Baileys)

1. Acesse **WhatsApp > Novo número > QR Code**.
2. Clique em conectar; o servidor abre uma conexão real com o WhatsApp e gera o QR Code.
3. Escaneie em **WhatsApp > Aparelhos conectados > Conectar um aparelho**.
4. A sessão fica persistida em `$DATA_DIR/baileys/{instanceId}` e é restaurada ao reiniciar o servidor (status conectado, reconectando ou aguardando leitura).

O adaptador ignora grupos, status e newsletters. Mensagens recebidas passam por deduplicação por `wa_message_id`, criação automática de contato/oportunidade, download de mídia (limitado para evitar arquivos enormes), orquestração de automações e IA. Mensagens enviadas pelo próprio número são registradas como saída.

**Riscos e limites do QR:** Baileys é uma biblioteca não oficial e pode deixar de funcionar se o WhatsApp mudar o protocolo. Para operação comercial em escala, prefira a API oficial (Cloud API). A sessão do Baileys é um arquivo sensível em disco; proteja o volume e faça backup.

### WhatsApp Cloud API (oficial)

1. No Meta for Developers, crie um app com o produto WhatsApp e obtenha `Phone number ID`, `WABA ID`, token de acesso, App Secret e um verify token escolhido por você.
2. Em **WhatsApp > Novo número > API oficial**, preencha os campos. Ao salvar, o servidor consulta a Graph API para confirmar o número e o token; se a validação falhar, a instância não é criada.
3. Configure o webhook da Meta em `https://SEU_DOMINIO/api/webhooks/whatsapp` com o mesmo verify token. A Meta primeiro envia `GET` com `hub.mode`, `hub.verify_token` e `hub.challenge`; depois envia `POST` assinado em `X-Hub-Signature-256`.
4. O servidor valida o verify token no `GET` e recalcula o HMAC-SHA256 do corpo bruto no `POST` com o App Secret antes de processar. Assinatura inválida é rejeitada com 401.

A URL pública precisa ser HTTPS e estar acessível pela Meta. Sem credenciais reais da Meta, a validação e a assinatura do webhook não puderam ser exercitadas com tráfego real da Meta (veja limitações).

### SMTP (recuperação de senha)

Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` e `SMTP_FROM`. O link enviado por e-mail usa `APP_URL/reset-password?token=...` e expira em 1 hora. Em desenvolvimento sem SMTP, a API retorna o link no campo `dev_reset_url` (e a tela de “Esqueci minha senha” orienta copiar o link), sem enviar e-mail. Em produção sem SMTP, a rota responde 503 com mensagem explícita.

## Segurança e multiempresa

- **Isolamento por empresa:** todas as consultas de dados de tenant filtram por `org_id` obtido da sessão, nunca de um campo enviado pelo cliente. Recursos de outra empresa retornam 404/403. Arquivos enviados ficam em `$DATA_DIR/uploads/{orgId}` e o download exige sessão da mesma empresa (ou administrador da plataforma).
- **Permissões no servidor:** cada rota protegida exige permissão específica (`requirePerm`/`requireAnyPerm`); o frontend só esconde o que o servidor já bloqueia. O papel `owner` sempre possui todas as permissões.
- **Sessões:** cookie `HttpOnly`, `SameSite=Lax`, `Secure` em produção, token aleatório de 32 bytes; no banco fica apenas o HMAC-SHA256 do token. Sessões expiram em 30 dias, são revogadas no logout, na troca/redefinição de senha e ao alterar papel ou participação.
- **Senhas:** bcrypt com custo 12; política mínima de 8 caracteres com letras e números; limite de tentativas por login/IP.
- **CSRF/origem:** em produção, requisições de escrita com cabeçalho `Origin` de outro domínio são recusadas (comparação com `Host`/`APP_URL`), além de `SameSite=Lax` no cookie.
- **Cabeçalhos:** `helmet` com CSP própria, `X-Frame-Options`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`. `x-powered-by` desativado. O SSE fica na mesma origem.
- **Rate limit:** login (5 tentativas/15 min por login/IP), cadastro, recuperação de senha e webhooks.
- **Webhooks:** verificação de verify token no `GET` e assinatura HMAC no `POST`, usando o corpo bruto. O processamento é assíncrono após responder 200 à Meta.
- **Criptografia de segredos:** chaves NVIDIA e credenciais Cloud API são cifradas com AES-256-GCM usando chave derivada de `APP_SECRET` via scrypt; nunca são devolvidas em texto pela API.
- **Auditoria:** ações administrativas e de conversa relevantes são registradas em `audit_logs` com usuário, empresa, entidade, IP e detalhe.
- **Uploads:** limite de 25 MB, tipos MIME permitidos por lista, nome aleatório gerado pelo servidor, sem execução de conteúdo, download com `Content-Disposition` seguro e checagem de empresa.
- **Mensagens de erro:** respostas genéricas no login e na recuperação de senha para não revelar existência de contas.
- **Tarefas agendadas:** acompanhamentos rodam em um agendador interno do processo a cada 30 segundos (sem fila externa). Em várias instâncias, seria necessário um lock/fila compartilhada.

## Backup automático no Supabase Storage

O Render gratuito não tem disco fixo: a cada deploy, reinício ou após um período sem uso o servidor perde o disco local. Para os dados sobreviverem de graça, ative o backup no Supabase (plano gratuito):

1. Crie um projeto em [supabase.com](https://supabase.com) (plano Free).
2. Em **Project Settings > API**, copie a **Project URL** e a chave **`service_role`** (secreta).
3. Cadastre no servidor (Render > Environment, ou secrets do projeto) as variáveis `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` (e, se quiser, `SUPABASE_BUCKET`).
4. Reinicie. O bucket privado `monches-backups` é criado automaticamente.

O que o backup salva e restaura sozinho:

- **Banco (`db/monches.db`):** cópia consistente gerada com `VACUUM INTO` e enviada logo após a inicialização e depois a cada 15 segundos quando há alterações, e também no desligamento normal do servidor (deploy/reinício). Ao iniciar com o disco vazio, o banco é baixado antes de abrir o SQLite.
- **Arquivos enviados (`uploads/{empresa}/{arquivo}`):** todo arquivo salvo é enviado ao bucket e baixado sob demanda se não estiver no disco local.
- **Sessões do WhatsApp (`baileys.tar.gz`):** pasta de credenciais do Baileys verificada a cada 15 segundos e enviada quando muda, restaurada no início para não precisar ler o QR de novo.
- **Segurança:** se a restauração falhar (rede fora, chave errada), o servidor sobe com banco novo mas **pausa o envio** para não sobrescrever a cópia salva na nuvem. O estado aparece em `GET /api/health` (`backup`).

Limites e avisos:

- Em queda brusca (SIGKILL, falta de energia) pode perder até cerca de 15 segundos de alterações; deploy e desligamento normal fazem o envio final.
- O plano gratuito do Supabase tem 1 GB de Storage e pausa o projeto após 7 dias sem uso; os dados continuam salvos e voltam ao clicar em **Restore** no painel do Supabase.
- Atrasos de rede não bloqueiam a aplicação: o envio roda em segundo plano e a falha aparece em `last_error` no `/api/health`.
- Sem as variáveis do Supabase, nada muda: o sistema continua usando só o SQLite local (dados perdidos quando o disco é apagado).

## Executar no Windows com WhatsApp QR (computador como servidor)

Este é o modo gratuito para manter o Baileys conectado sem contratar hospedagem: o computador executa o processo Node.js e guarda o banco SQLite em `data/`. O painel e as conversas continuam usando o mesmo servidor; o Supabase Storage recebe cópias do banco, mídias e credenciais do Baileys quando configurado.

### Preparação única

1. Instale **Node.js 24 LTS** (Node 22.5+ é o mínimo).
2. Instale o Cloudflare Tunnel gratuito: `winget install --id Cloudflare.cloudflared --exact`.
3. Baixe/clonе este repositório no computador e abra PowerShell na pasta do projeto.
4. Execute `npm install`.
5. Copie `.env.example` para `.env` e preencha:
   - `APP_SECRET`: segredo aleatório forte (32+ caracteres).
   - `SUPABASE_URL`: URL do projeto Supabase.
   - `SUPABASE_SERVICE_ROLE_KEY`: chave secreta service_role do projeto, somente no arquivo local do servidor.
   - `SUPABASE_BUCKET=monches-backups`.
6. Mantenha `.env` privado; ele não deve ser enviado ao GitHub nem compartilhado.

### Iniciar

No PowerShell, execute:

```powershell
Set-ExecutionPolicy -Scope Process Bypass
.\start-windows.ps1
```

O script verifica Node, instala dependências se necessário, compila o painel, abre um Cloudflare Quick Tunnel e inicia o servidor. Ele mostra um endereço público `trycloudflare.com`; use esse endereço no celular e em outros dispositivos. O endereço rápido pode mudar quando o túnel for reiniciado. O servidor permanece rodando na janela do PowerShell.

**Importante:** não feche a janela nem deixe o Windows suspender. Para manter 24 horas, deixe o computador ligado, conectado à internet e com suspensão desativada. Se o WhatsApp desconectar, o Baileys tenta reconectar; se o PC reiniciar, execute o script novamente. O QR não deve precisar ser lido de novo enquanto a sessão salva continuar válida.

### Persistência e cópias de segurança

- Banco principal: `data/monches.db` no computador.
- Sessão QR/Baileys: `data/baileys/`.
- Mídias: `data/uploads/`.
- Com Supabase configurado, o banco é sincronizado periodicamente, mídias são copiadas ao serem recebidas/enviadas e a sessão Baileys é copiada quando muda.
- No encerramento normal com Ctrl+C, o servidor tenta enviar a cópia final antes de fechar.
- Se o PC ficar desligado, o painel e os dados já copiados continuam na nuvem, mas o WhatsApp não recebe nem envia mensagens até o servidor voltar.

O Cloudflare Quick Tunnel gratuito fornece um endereço temporário, não um domínio fixo. O endereço muda ao reiniciar o túnel; isso não apaga o banco nem a sessão.

## Deploy no Render

O arquivo `render.yaml` descreve um Web Service Node com disco persistente:

- Build: `npm ci && npm run build`
- Start: `npm start`
- Health check: `/api/health`
- Disco: 5 GB montado em `/opt/render/project/src/data` com `DATA_DIR` apontando para ele
- `APP_SECRET` gerado automaticamente; `APP_URL`, chaves NVIDIA e SMTP devem ser preenchidos no painel do Render (marcados como `sync: false`).

Passos:

1. Suba este repositório no GitHub/GitLab e crie um **Blueprint** no Render usando `render.yaml` (ou crie o serviço manualmente com as mesmas configurações).
2. Defina `APP_URL` com a URL HTTPS pública do serviço (ex.: `https://monches-whatsapp-crm.onrender.com`). Sem isso, links de convite podem apontar para o localhost e a checagem de origem pode rejeitar escritas.
3. Preencha as variáveis de SMTP e, se desejar, `NVIDIA_API_KEY` (ou configure a chave pela interface depois).
4. No primeiro deploy, acesse a URL, entre com `monches` / `7102` e troque a senha.
5. Para a API oficial do WhatsApp, cadastre o webhook com a URL pública `https://SEU_DOMINIO/api/webhooks/whatsapp`.
6. Para sobreviver ao disco efêmero do plano gratuito, configure `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` (veja [Backup automático no Supabase Storage](#backup-automático-no-supabase-storage)).

O plano gratuito do Render não oferece disco persistente; use o backup no Supabase Storage (grátis) ou um plano pago com disco (o `render.yaml` usa `starter`).

> O `cloud_show_dev_server`/preview deste ambiente mostra a aplicação rodando localmente, mas não substitui o deploy em produção nem foi usado para validar o Render.

## Testes realizados e limitações

### O que foi verificado localmente

- `npm run typecheck` e `npm run build` (frontend + servidor): **passaram** (o build apenas alerta sobre o tamanho do bundle principal, ~945 kB antes da minificação).
- **API (via HTTP real no servidor de produção local, com banco limpo):** login inicial com senha obrigatória de troca, política de senha, rate limit de login, sessão, dashboard, categorias, contatos (criação, edição, busca, notas, exclusão com histórico), oportunidades e Kanban (Fechado → ganho, Perdido → perdido, retorno → aberto), relatórios (totais, séries, filtros, validação de datas e conversão de oportunidade ganha), configurações (fuso, horário comercial, feriados, respostas rápidas), base de conhecimento (pendente/aprovada/rejeitada, edição, importação e duplicidade), instruções, sessões de treinamento, automações (validação, criação, pausa, reativação), permissões e CRUD de operadores, convites, registro de nova empresa, isolamento entre tenants (categorias, contatos, conversas, arquivos e configurações), suspensão/reativação de empresa, notificações e auditoria.
- **Falhas explícitas sem credenciais:** teste real da NVIDIA sem chave retorna erro claro (não simula sucesso); simulador sem chave não grava resposta falseada; envio de mensagem sem WhatsApp conectado retorna 409 e não grava a mensagem; credenciais falsas da Cloud API são rejeitadas; acompanhamento vencido sem WhatsApp falha com status `failed` e notificação (não marca como enviado).
- **Ingestão de mensagem:** contato e oportunidade automáticos, conversa criada, deduplicação por `wa_message_id`, fallback “IA indisponível” para a fila humana com nota e notificação, automação por palavra-chave aplicando categoria, etiqueta e agendamento de follow-up, conversa sem IA acumulando não lidas, respostas humanas (assumir, finalizar, reabrir, devolver à IA, etiquetas, importância), isolamento entre empresas e limpeza.
- **Upload/download/SSE:** upload autenticado, download pela própria empresa, bloqueio para outra empresa (403) e sem sessão (401), `Content-Disposition` em download, rejeição de HTML, SSE autenticado com evento `ready` e entrega de `categories_update` em tempo real.
- **WhatsApp QR real:** criação de instância, conexão e geração de **QR Code real** pelo Baileys com status “aguardando leitura”; pausa da IA por número, desconexão, exclusão e rejeição de credenciais falsas da API oficial.
- **Interface no navegador (Chromium):** login `monches/7102`, tela de troca obrigatória de senha, Visão geral, as 11 rotas administrativas carregando sem erros, Inbox com conversa aberta em 1440×900, Kanban em 1440×900 e telas mobile em 390×844 (lista de conversas, chat e Visão geral) sem rolagem horizontal. Durante a revisão visual foram corrigidos: o “0” ao lado do horário nas mensagens recebidas, a sobreposição dos botões do cabeçalho do chat e a rolagem horizontal da Visão geral no celular.

### O que não foi possível validar (depende de credenciais ou serviços externos)

- **Resposta real da NVIDIA:** nenhuma chamada autenticada foi feita; a chave não está disponível. O fluxo de RAG, prompt e parser JSON está implementado, mas a qualidade das respostas e o formato exato do modelo só podem ser confirmados com uma chave válida em **Inteligência artificial > Testar conexão**.
- **WhatsApp QR de ponta a ponta:** o QR real foi gerado, mas não foi escaneado com um celular. Portanto, envio e recebimento reais de texto/mídia por um número conectado, reconexão após queda e download de mídia recebida do WhatsApp não foram exercitados contra os servidores do WhatsApp. A ingestão foi validada chamando o mesmo adaptador diretamente.
- **WhatsApp Cloud API:** não havia conta/token da Meta. A validação na Graph API, o envio real, o webhook público e a assinatura `X-Hub-Signature-256` com tráfego da Meta não foram testados; credenciais inválidas foram corretamente rejeitadas.
- **SMTP:** nenhum e-mail real foi enviado (sem servidor SMTP configurado). O link de recuperação em desenvolvimento e a rejeição em produção sem SMTP estão implementados.
- **Notificações push com o app fechado:** não há Web Push/VAPID. As notificações aparecem como toast e notificação do navegador enquanto a aba está aberta (o service worker mínimo permite instalar o PWA e exibe a notificação). Para push real com o app fechado seria necessário um serviço de push.
- **Importação de documentos:** apenas `.txt`, `.md`, `.csv` e `.json` (até 800 KB). PDF, DOCX e planilhas não têm extração de texto; é necessário copiar o conteúdo para texto ou cadastrar manualmente.
- **Render:** o deploy no Render não foi executado nem testado neste ambiente.
- **Escala horizontal:** o SQLite e o agendador interno pressupõem uma única instância do servidor.

## Estrutura do projeto

```
├── server/                 API Express + TypeScript
│   ├── index.ts            Entrada, segurança, SSE, uploads, estáticos, agendador
│   ├── db.ts               Schema SQLite e helpers de consulta/transação
│   ├── lib.ts              Erros, criptografia, tokens, SMTP, SSE
│   ├── auth.ts             Permissões, seed, sessões, middlewares, convites, auditoria, notificações
│   ├── ai.ts               Agente NVIDIA, RAG, prompt e parser JSON
│   ├── wa-manager.ts       Baileys (QR) e Cloud API (Meta), webhook
│   ├── outbound.ts         Envio persistido de texto/mídia
│   ├── inbound.ts          Ingestão de mensagens e orquestração IA/automações
│   ├── automations.ts      Gatilhos, condições, ações e follow-ups
│   ├── hours.ts            Fuso, horário comercial e feriados
│   └── routes/             auth, conversations, whatsapp, ai, crm, admin, automations, stats
├── src/                    Frontend React + Tailwind
│   ├── App.tsx             Rotas, guardas de autenticação e permissão
│   ├── main.tsx            Bootstrap e registro do service worker em produção
│   ├── components/         Layout, UI (botões, modais, inputs...), toasts, Logo
│   ├── contexts/           AuthContext, RealtimeContext (SSE)
│   ├── lib/                api.ts (fetch), format.ts (datas, telefone, bytes)
│   └── pages/              AuthPages, Dashboard, WhatsApp, Inbox, AI, Training,
│                           Contacts (lista + Kanban), Categories, Operators,
│                           Automations, Reports, Settings, Companies
├── public/                 manifest.webmanifest, icon.svg, sw.js
├── data/                   Gerado em runtime (ignorado pelo git): banco, sessões Baileys, uploads
├── .env.example            Exemplo de variáveis de ambiente
├── render.yaml             Blueprint para Render com disco persistente
└── README.md
```

## Solução de problemas

- **“APP_SECRET é obrigatório em produção”**: defina `APP_SECRET` com pelo menos 16 caracteres ou rode com `npm run start:dev` em desenvolvimento.
- **Link de convite aponta para localhost**: ajuste `APP_URL` para a URL pública e reinicie.
- **Erro 403 em POST no navegador em produção**: verifique se `APP_URL` corresponde exatamente ao domínio acessado (esquema e host, sem barra no final).
- **Recuperação de senha retorna 503**: configure SMTP em produção. Em desenvolvimento, use o link retornado pela API.
- **“IA indisponível” nas conversas**: cadastre a chave NVIDIA em **Inteligência artificial** e clique em **Testar conexão**.
- **Mensagem não envia**: confira em **WhatsApp** se o número está “Conectado”. O sistema não simula envio quando o canal está desconectado.
- **Porta 3000 em uso**: encerre o processo anterior ou defina `PORT` para outra porta.
