# Como colocar o site da Chinoá no ar (Supabase + Vercel)

São duas contas grátis: o **Supabase** guarda os dados e faz o login, e a **Vercel** hospeda o site, puxando o código direto deste repositório do GitHub. Leva uns 20 minutos. Ninguém além de você precisa saber as suas senhas, nem eu.

Arquivos deste repositório:

| Arquivo | Para que serve |
|---|---|
| `index.html`, `style.css`, `app.js` | O site, com todas as funções que já existiam |
| `supabase-db.js` | Login e ligação com o banco online |
| `supabase.js` | Biblioteca oficial do Supabase (não mexer) |
| `config.js` | Onde entram o endereço e a chave do seu banco (passo 3) |
| `supabase-setup.sql` | Cria as tabelas e as regras de segurança (passo 2) |

---

## Passo 1. Criar o banco no Supabase

1. Entre em **supabase.com** e clique em **Start your project**. Crie a conta (pode ser com o GitHub ou com e-mail).
2. Clique em **New project**.
   - **Name:** `chinoa-cmv`
   - **Database Password:** clique em **Generate a password** e guarde num lugar seguro (só você usa; o site não precisa dela).
   - **Region:** `South America (São Paulo)`.
   - Plano **Free**.
3. Clique em **Create new project** e espere uns 2 minutos até ele ficar pronto.

## Passo 2. Preparar as tabelas

1. No menu da esquerda, abra **SQL Editor**.
2. Abra o arquivo `supabase-setup.sql` aqui no GitHub, clique no botão de copiar (ícone de duas folhas, em cima do código) e cole no editor.
3. **Antes de rodar**, vá até o fim do texto e troque `troque-pelo-seu-email@exemplo.com` pelo seu e-mail, em letras minúsculas. Se já quiser liberar as nutricionistas, coloque um e-mail por linha, assim:
   ```sql
   insert into public.equipe (email) values
     ('voce@exemplo.com'),
     ('nutri1@exemplo.com'),
     ('nutri2@exemplo.com')
   on conflict do nothing;
   ```
4. Clique em **Run**. Deve aparecer "Success. No rows returned".

## Passo 3. Ligar o site ao banco

1. No topo do projeto, clique em **Connect** (ou vá em **Project Settings → API Keys**).
2. Copie dois valores:
   - **Project URL**, algo como `https://abcdefgh.supabase.co`
   - **Publishable key**, que começa com `sb_publishable_…` (se só aparecer a "anon key", pode usar ela).
3. Aqui no GitHub, abra o arquivo `config.js`, clique no **lápis** (Edit this file) e troque os dois valores entre aspas.
4. Clique em **Commit changes…** e confirme em **Commit changes**.

> Nunca use a **secret key** (`sb_secret_…`) nem a "service_role" no site. Se preferir, me mande só a URL e a publishable key aqui no chat (elas são públicas por natureza) que eu preencho o `config.js` no repositório para você.

## Passo 4. Fechar o cadastro e criar os logins

Só entra quem você cadastrar.

1. No menu da esquerda: **Authentication → Sign In / Providers** (em algumas versões, **Authentication → Settings**).
   - Desligue **Allow new users to sign up**.
   - Confira que **Email** está ligado.
2. **Authentication → Users → Add user → Create new user**.
   - Coloque o e-mail e uma senha provisória.
   - Marque **Auto Confirm User**.
   - Faça isso para você e para cada nutricionista.
3. Passe a senha provisória para cada pessoa. Ao entrar, ela pode clicar em **Trocar senha**, no canto de cima do site.

> Para alguém entrar, o e-mail precisa estar **nos dois lugares**: no usuário (este passo) e na lista `equipe` (passo 2). Para incluir alguém depois, crie o usuário e rode no SQL Editor:
> `insert into public.equipe (email) values ('nova@exemplo.com');`
> Para tirar alguém: `delete from public.equipe where email = 'pessoa@exemplo.com';` e apague o usuário em **Authentication → Users**.

## Passo 5. Publicar na Vercel (ligada ao GitHub)

1. Entre em **vercel.com** e clique em **Sign Up**. Escolha o plano **Hobby** (grátis) e **Continue with GitHub**, usando a mesma conta do GitHub deste repositório.
2. No painel, clique em **Add New… → Project**.
3. Em **Import Git Repository**, ache `chinoa.cmv` e clique em **Import**. Se ele não aparecer, clique em **Adjust GitHub App Permissions** e libere o repositório.
4. Na tela de configuração:
   - **Project Name:** `chinoa-cmv`
   - **Framework Preset:** `Other`
   - Não precisa mexer em **Build and Output Settings** nem em **Environment Variables**.
5. Clique em **Deploy**. Em menos de um minuto aparece o endereço do site, algo como `https://chinoa-cmv.vercel.app`. Esse é o link para mandar às nutricionistas.

## Passo 6. Avisar o Supabase do endereço do site

Necessário para o link de "Esqueci minha senha" voltar ao site certo.

1. No Supabase: **Authentication → URL Configuration**.
2. Em **Site URL**, cole o endereço da Vercel (ex.: `https://chinoa-cmv.vercel.app`) e salve.

## Passo 7. Ligar a leitura de foto da nota (aba "Foto da nota")

A aba "Foto da nota" manda a foto para a função `ler-nota` do Supabase, que usa o Claude para ler os itens. Cada leitura custa alguns centavos de dólar na conta da Anthropic.

1. Crie uma chave de API em **platform.claude.com → API Keys → Create Key** (precisa de crédito na conta: **Billing**). Copie a chave, que começa com `sk-ant-`.
2. No Supabase: **Edge Functions → Secrets → Add new secret**. Nome: `ANTHROPIC_API_KEY`. Valor: a chave copiada. Salve.
3. Publique a função, se ainda não estiver em **Edge Functions**: **Deploy a new function → Via Editor**, nome `ler-nota`, cole o conteúdo de `supabase/functions/ler-nota/index.ts`, e em **Settings** da função desligue **Verify JWT** (a função já confere o login e a lista `equipe` sozinha).

A chave nunca vai para o site nem para o GitHub: fica só no Supabase. Nunca cole a chave no `config.js`.

## Pronto. Para testar

1. Abra o endereço da Vercel e entre com o seu e-mail e senha.
2. Cadastre um estabelecimento de teste.
3. Abra o mesmo endereço noutro computador ou no celular, entre com outro login, e veja que os dados aparecem lá também. As alterações de uma pessoa aparecem na tela da outra em poucos segundos.

---

## Dúvidas comuns

**Como atualizo o site quando houver uma versão nova?**
É automático. Toda alteração enviada para a branch `main` deste repositório (por você, pelo GitHub ou pelo Claude) é publicada pela Vercel em cerca de um minuto. Os dados não se perdem, porque ficam no Supabase.

**O repositório é público. Tem problema?**
Qualquer pessoa pode ver o código, mas não os dados. A chave do `config.js` é pública por natureza, e quem protege os dados é o login junto com a lista `equipe`. Se preferir esconder o código, em **Settings → General → Danger Zone → Change visibility** dá para deixar o repositório privado. A Vercel continua funcionando.

**Dá para usar sem internet ou sem o Supabase?**
Não nesta versão. Enquanto o `config.js` não estiver preenchido, o site mostra um aviso pedindo a configuração.

**Quero um endereço próprio (ex.: cmv.chinoa.com.br).**
Na Vercel: projeto → **Settings → Domains → Add**, e siga as instruções de DNS do seu provedor de domínio. Depois atualize a **Site URL** do passo 6.

**"Seu e-mail ainda não foi liberado".**
O login existe, mas o e-mail não está na lista `equipe`. Rode o `insert` do passo 4.

**O projeto grátis do Supabase pausa?**
Projetos grátis sem nenhum acesso por 7 dias podem ser pausados. Com uso semanal isso não acontece; se acontecer, é só entrar no painel do Supabase e clicar em **Restore**. Os dados continuam lá.

**Backup.**
Use os botões de exportar CSV do próprio site. O plano grátis do Supabase não guarda backups automáticos para restaurar.
