# Confiauto • Territórios Serra

Mapa interativo dos bairros oficiais de Serra, Vitória, Cariacica e Vila Velha/ES para planejar a atuação comercial da Confiauto. A aplicação usa GitHub Pages como site estático e Supabase para autenticação e dados compartilhados de campo.

## Acesso ao painel

Gerentes e supervisores entram com e-mail e senha. No primeiro acesso, cada supervisor pode criar a própria conta e equipe; a equipe tem nome, cor e cadastro dos consultores por nome. Consultores não recebem conta nem acesso ao sistema.

As instruções técnicas e o esquema do banco estão em [supabase/README.md](supabase/README.md). O app usa Supabase para autenticação e dados compartilhados.

## Recursos do painel

- Cadastro de supervisor com criação automática da equipe própria.
- Login e recuperação de senha por e-mail; somente gerente e supervisores entram no painel.
- Foto de perfil privada, com envio de imagem até 5 MB.
- Supervisores cadastram consultores na equipe e lançam um compromisso individual por vez, com bairro, consultor, data, metas e ação planejada.
- Mais de uma equipe pode ser atribuída ao mesmo bairro; vários consultores podem receber compromissos individuais para a mesma região.
- Gerente acompanha as equipes, vê todas as programações e extrai relatório diário em CSV.
- Gerente também extrai o planejamento mensal no formato **Padrão Davi**, com uma aba por equipe, projeções semanais e consolidação regional.
- Atualização em tempo real e dados protegidos por Row Level Security: supervisores registram compromissos só para consultores das próprias equipes; gerentes veem todos.

O relatório mensal consolida os compromissos individuais do mês. Como o formulário ainda não pede turno nem tipo da ação, essas colunas são exportadas vazias e sinalizadas na observação do arquivo. As vendas projetadas correspondem às metas individuais de contratos.

O mapa interativo reúne 129 bairros e a área rural de Serra, 80 bairros de Vitória, 100 bairros de Cariacica e 92 bairros de Vila Velha, todos em polígonos clicáveis e separados por município. Os limites de Serra vêm da camada **PLA_BairroLei45142016**; os de Vitória, da camada **Limite dos bairros — Lei 8.611/2013**; os de Cariacica e Vila Velha, da camada estadual **IJSN — Bairros ES (2020)**, com limites oficiais e referências às Prefeituras. Os GeoJSONs municipais ficam incluídos no app como cópias cartográficas, com consulta às camadas oficiais como reserva. O mapa-base usa OpenStreetMap.

## Prévia local

Na pasta do projeto, inicie um servidor estático:

```sh
python3 -m http.server 8000
```

Depois abra [http://localhost:8000](http://localhost:8000). O login usa o mesmo banco compartilhado do app publicado.
