# Confiauto • Territórios Serra

Mapa interativo dos bairros oficiais de Serra, Vitória, Cariacica e Vila Velha/ES para planejar a atuação comercial da Confiauto. A aplicação usa GitHub Pages como site estático e Supabase para autenticação e dados compartilhados de campo.

## Acesso ao painel

O backend Supabase já está conectado. Qualquer pessoa poderá criar um cadastro de consultor diretamente na tela de login, escolher sua equipe e confirmar o e-mail. Contas administrativas e de supervisão continuam sendo criadas pelo gerente.

As instruções técnicas e o esquema do banco estão em [supabase/README.md](supabase/README.md). O app exige login; os relatos são compartilhados conforme o papel de cada usuário.

## Recursos do painel

- Cadastro público para consultores com escolha de equipe; o papel é definido pelo servidor.
- Login e recuperação de senha por e-mail.
- Convites administrativos por e-mail para supervisores.
- Foto de perfil privada, com envio de imagem até 5 MB.
- Supervisores registram ações em vários bairros; consultores escolhem bairros e registram a data e sua programação.
- Marcadores no mapa indicam a data e o bairro das atividades registradas.
- Administradores veem todas as equipes; supervisores e consultores consultam os próprios registros.
- Atualização do painel em tempo real e dados protegidos por Row Level Security.
- Distribuição das áreas em cinco equipes com cores diferentes.

O mapa interativo reúne 129 bairros e a área rural de Serra, 80 bairros de Vitória, 100 bairros de Cariacica e 92 bairros de Vila Velha, todos em polígonos clicáveis e separados por município. Os limites de Serra vêm da camada **PLA_BairroLei45142016**; os de Vitória, da camada **Limite dos bairros — Lei 8.611/2013**; os de Cariacica e Vila Velha, da camada estadual **IJSN — Bairros ES (2020)**, com limites oficiais e referências às Prefeituras. Os GeoJSONs municipais ficam incluídos no app como cópias cartográficas, com consulta às camadas oficiais como reserva. O mapa-base usa OpenStreetMap.

## Prévia local

Na pasta do projeto, inicie um servidor estático:

```sh
python3 -m http.server 8000
```

Depois abra [http://localhost:8000](http://localhost:8000). O login usa o mesmo banco compartilhado do app publicado.
