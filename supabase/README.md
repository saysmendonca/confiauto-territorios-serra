# Backend compartilhado Confiauto Serra

O app do GitHub Pages já está conectado ao Supabase. O esquema SQL está em [supabase-schema.sql](../supabase-schema.sql).

O endereço do site e a chave publicável ficam em `supabase-config.js`. Essa chave pode ser usada no navegador. Nunca publique uma chave `service_role`.

## E-mails de acesso

A confirmação do cadastro e a recuperação de senha usam os e-mails do Supabase Auth. Para enviar com domínio próprio ou maior volume, configure SMTP em **Authentication → Emails**.

A conta administradora é `supervisaoconfiauto@gmail.com`. Somente gerente e supervisores têm acesso ao painel. O cadastro público cria exclusivamente contas de supervisor; cada supervisor cria sua equipe e registra os consultores por nome, sem conta individual.

## Dados do app

Supervisores registram um compromisso por vez, associando uma equipe própria, um consultor, um bairro, uma data, um turno e o tipo da ação. Cada linha guarda metas individuais de contratos e cotações, ação planejada e observação opcional. Compromissos diferentes podem compartilhar o mesmo bairro, inclusive de equipes diferentes. Gerentes veem os compromissos de todas as equipes; cada supervisor vê apenas os próprios. O gerente atribui uma ou mais equipes a cada bairro. Os dados recebem atualizações em tempo real e as fotos de perfil ficam privadas no Supabase Storage.

## Atualização do projeto existente

As migrations de supabase/migrations são aplicadas na ordem das datas. A migration 20261201_individual_consultant_commitments.sql adiciona compromissos individuais e atribuições compartilhadas de bairro/equipe, sem apagar relatos existentes; a migration 20261204_action_shift_type.sql adiciona turno e tipo da ação nos compromissos. O cadastro público deve permanecer ativado: o trigger força todo novo cadastro a receber o perfil supervisor; consultores não recebem login. O gerente pode extrair o CSV diário e o planejamento mensal Padrão Davi, separado por equipe e com consolidação semanal. Registros mensais antigos podem não conter turno e tipo da ação.
