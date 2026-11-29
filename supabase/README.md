# Backend compartilhado Confiauto Serra

O app do GitHub Pages já está conectado ao Supabase. O esquema SQL está em [supabase-schema.sql](../supabase-schema.sql); a função de convites `invite-user` atende contas administrativas e de supervisão.

O endereço do site e a chave publicável ficam em `supabase-config.js`. Essa chave pode ser usada no navegador. Nunca publique uma chave `service_role`.

## E-mails de acesso

O SMTP padrão do Supabase só envia mensagens para membros da equipe da organização. Para convidar supervisores externos, configure um SMTP próprio em **Authentication → Emails** no projeto. Os convites feitos pelo painel dependem dessa entrega por e-mail.

A conta administradora inicial é `supervisaoconfiauto@gmail.com`. Somente gerente e supervisores têm acesso ao painel. O gerente convida supervisores e vincula cada pessoa a uma equipe; integrantes de campo são informados pelo supervisor em cada programação diária, sem conta individual.

## Dados do app

Supervisores podem selecionar vários bairros e registrar, para cada bairro e data, os integrantes presentes, as metas de contratos e cotações, a ação planejada e uma observação opcional. Gerentes veem os relatos de todas as equipes; cada supervisor acessa apenas seus próprios registros. Cada registro aparece no mapa com marcador de data e local. Os dados recebem atualizações em tempo real e as fotos de perfil ficam privadas no Supabase Storage.

## Atualização do projeto existente

Execute `migrations/20261129_daily_supervisor_commitments.sql` no Supabase SQL Editor para incluir compromissos diários e restringir as políticas do banco a gerente e supervisores. Em Authentication → Sign In / Providers, desative **Allow new users to sign up** para impedir novos cadastros públicos. Convites de supervisores continuam sendo enviados pelo gerente.
