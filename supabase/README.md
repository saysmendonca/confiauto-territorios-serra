# Backend compartilhado Confiauto Serra

O app do GitHub Pages já está conectado ao Supabase. O esquema SQL está em [supabase-schema.sql](../supabase-schema.sql).

O endereço do site e a chave publicável ficam em `supabase-config.js`. Essa chave pode ser usada no navegador. Nunca publique uma chave `service_role`.

## E-mails de acesso

A confirmação do cadastro e a recuperação de senha usam os e-mails do Supabase Auth. Para enviar com domínio próprio ou maior volume, configure SMTP em **Authentication → Emails**.

A conta administradora é `supervisaoconfiauto@gmail.com`. Somente gerente e supervisores têm acesso ao painel. O cadastro público cria exclusivamente contas de supervisor; cada supervisor cria sua equipe e registra os consultores por nome, sem conta individual.

## Dados do app

Supervisores podem selecionar vários bairros e registrar, para cada bairro e data, os integrantes presentes, as metas de contratos e cotações, a ação planejada e uma observação opcional. Gerentes veem os relatos de todas as equipes; cada supervisor acessa apenas seus próprios registros. Cada registro aparece no mapa com marcador de data e local. Os dados recebem atualizações em tempo real e as fotos de perfil ficam privadas no Supabase Storage.

## Atualização do projeto existente

Execute `migrations/20261129_supervisor_owned_teams.sql` no Supabase SQL Editor para limpar os relatórios e equipes antigas, habilitar equipes próprias por supervisor e criar a função de cadastro seguro. O cadastro público deve ficar ativado: o trigger do banco força todo novo cadastro a receber o perfil supervisor, e consultores não podem entrar no painel. Relatórios diários contêm presença de consultores, metas de contratos e cotações, ação planejada e observações. O gerente pode exportar por data um CSV com os totais do dia.
