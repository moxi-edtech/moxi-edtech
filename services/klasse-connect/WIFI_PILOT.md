# KLASSE Connect Wi-Fi — P0 Curtume

Estado: **candidato de engenharia, não instalado nem activado**. Base auditada:
`44dd0efa2f44a17c585675f7712faddc0dafa97e` (main, 20/12/2026).

## Objectivo

Professores ligam-se a `CURTUME-KLASSE`, na escola, e utilizam o KLASSE sem dados
móveis próprios, sem acesso à restante Internet nem à LAN administrativa.
Não instalar aplicações, certificados CA ou VPN nos telemóveis pessoais.
A ligação NetCasa existente permanece a mesma. Não alterar o ZTE, DNS da
secretaria, Cloudflare Access de homologação, Supabase, filas ou agente SMS.

## Evidências e lacuna

- ZTE T3000 (firmware UNITEL): SSID secundário e isolamento disponíveis;
  segundo SSID recebe IPv4 da LAN 192.168.18.0/24; filtro URL não suporta
  HTTPS (ajuda WebUI observada). Regras MAC/IP limitadas e política global.
  Sem evidência de firewall por SSID ou VLAN própria. Não aplicar deny global.
- Portátil disponível, chipset, Ethernet, RAM e cobertura ainda por verificar.
- `agent.py` e `windows_store.py`: associação e credencial vinculadas ao
  transporte SMS/modem. A rota `/api/workers/klasse-connect` é estrita,
  heartbeat e RPCs resolvem o gateway SMS. Não enviar campos Wi-Fi nesse
  contrato nem inventar fingerprint. `network_route.py` é diagnóstico IPv4
  Windows somente leitura. O instalador é current-user; não elevar o agente.
- `apps/web/src/app/super-admin/klasse-connect/page.tsx`: Central/SMS,
  futuro ponto de composição das capacidades, não duplicar portal.
- Inventário Cloudflare read-only em 20/12: 2 regras Gateway (Do Not Inspect
  HTTP activa; Default deny for private traffic L4 desactivada), 0 DNS
  locations, 0 Mesh nodes, 0 routes, 3 apps Access de homologação, TLS
  decryption desactivado. Não modificar tais recursos neste piloto.
- Mesh on-ramp Linux permite tráfego público dos dispositivos atrás do nó
  via Gateway; isto não comprova que o encaminhamento ou a conservação
  do escopo/source IP funciona no T3000/portátil. Mesh é beta. Validar
  plano, quotas, contabilização e custos da conta antes de qualquer activação.

## Fronteira e arquitectura proposta

ZTE — Ethernet — portátil Linux dedicado — AP Wi-Fi de sub-rede exclusiva
— docentes. O portátil é o único gateway dos docentes; sem ponte directa à
LAN do ZTE. Hostapd/AP isolation, DHCP/DNS local restrito ao AP, firewall
local default-drop para esse segmento, saída apenas via caminho Mesh
validado. Gateway Cloudflare filtra destinos. Sem TLS MITM. Não aceitar
IPv6, UDP de saída (incluindo QUIC) nem DNS directo dos docentes no piloto
até haver um contrato de enforcement explícito para esses protocolos.
DNS deve ser resolvido pelo serviço local com upstream Gateway isolado e
verificado, nunca pelo ZTE ou resolver alternativo dos clientes.

O plano de controlo KLASSE não está no plano de dados. P0 independente do
backend, zero pedidos, tabelas, writes, jobs, Realtime ou Workers adicionais.
O futuro registo de equipamento deve reutilizar o ciclo de vida do Connect,
explicitar capacidade Wi-Fi e credencial revogável limitada ao escopo; não
herdar autorização SMS, nem gerar identidades artificiais. Telemetria mínima
agregada por gateway, sem histórico DNS nem dados pessoais, sem per-device
polling. Só definir contrato/API após validar o plano de dados. Uma falha
do backend não deve abrir ou reconfigurar a rede. Falha de política, DNS,
Mesh ou serviço local deve fechar a saída Wi-Fi (fail-closed), não passar
directamente ao ZTE. Administração continua operacional.

## Entrega P0 — execução local, read-only/offline

Python 3.10+ (stdlib). Nenhum pacote de rede é instalado pelo código.
O pré-teste Linux usa iproute2 e iw já instalados, comandos somente leitura.
Em Windows o comando devolve plataforma não suportada para o piloto Mesh;
não formata nem mexe no sistema. Preferir Linux live USB num portátil
dedicado, sem alterar o disco Windows; confirmar suporte da distribuição
e chipset, presença física e alimentação. Seleccionar os nomes reais das
interfaces localmente (não publicar IP, MAC, SSID, serial ou acesso remoto).

```sh
cd services/klasse-connect
python -m unittest -v test_wifi_pilot
python wifi_pilot.py qualify --uplink eth0 --wifi wlan0 --cidr 10.83.42.0/24
```

Nomes e CIDR são exemplos **não reservados**. Escolher localmente uma rede
RFC1918 sem sobreposição com LAN/rotas/segmentos das restantes escolas;
o comando identifica interface distinta, Wi-Fi não associado, modo AP
anunciado, rota IPv4 exclusivamente por uplink e ausência de sobreposição.
Não certifica cobertura, capacidade de clientes, Ethernet física, driver,
suporte de Mesh ou segurança efectiva. Sem testes de rede activos.

### Inventário de dependências

Capturar HAR local, com conta de teste e dados sintéticos, a partir de
sessão autenticada do portal docente (login/refresh/logout, turmas,
notas, presença, horários e downloads). O HAR bruto contém potencialmente
segredos; não anexar nem enviar ao suporte, GitHub, Cloudflare ou ChatGPT.
Extrair só hostnames HTTPS/WSS:

```sh
python wifi_pilot.py inventory /caminho/local/test.har
```

Resultado é inventário **não revisto**. Revisar finalidade, propriedade e
necessidade de cada destino; adicionar apenas hosts exactos revisados, nunca
`*.supabase.co`, IPs partilhados, curingas ou todo Cloudflare. Comparar com a
configuração efectiva do site e fluxos de autenticação e armazenamento.
Apenas app.klasse.ao está confirmado aqui; não considerar lista completa.

```sh
python wifi_pilot.py plan --school curtume --cidr 10.83.42.0/24 \
  --existing-cidr 192.168.18.0/24 --host app.klasse.ao
```

Passar todos os CIDRs já atribuídos e LANs existentes por argumentos
repetidos. A ferramenta recusa sobreposição/wildcard/IP/URL e gera duas
regras L4 **desactivadas** (allow SNI exacto TCP/443, block restante)
limitadas ao on-ramp Mesh + origem privada dedicada, em ordem proposta.
O output é um plano de revisão, não payload para importação directa.
Não existe comando de apply/publicação, nem credenciais ou chamadas externas.
O mesmo escopo deve ser confirmado nos logs, inclusive para acessos
negados; se a Cloudflare não preservar IP original ou não suportar os
selectores no plano, parar e rever a arquitectura. Não alargar a regra
a todo o account. O DNS precisa de política isolada própria e prioridade
verificada; não reutilizar os seletores L4 para DNS sem validar a gramática.

### Limitação de segurança incontornável nesta fase

Allowlist de SNI não é uma prova de autorização de destino: SNI é fornecido
pelo cliente, IPs CDN podem ser partilhados, ECH oculta o nome e HTTP/2 pode
reutilizar conexões. DNS allowlist isoladamente também não impede contorno.
É obrigatório vincular a decisão ao destino real resolvido pelo resolver
controlado ou a um proxy de destino restrito, negar endereços directos,
testar SNI forjado, domain fronting, coalescing, ECH, DoH/DoT, DNS externo,
VPN e QUIC/IPv6. Não criar fallback permissivo para browsers incompatíveis.
Se não houver enforcement suficiente sem certificados em BYOD, não
declarar acesso exclusivo nem activar a rede; avaliar arquitectura local
de proxy restrito ou revisão do requisito. Os drafts não constituem
uma solução de segurança activa.

## Backlog / gates antes do piloto

| Gate | Entrega / evidência |
|---|---|
| P0 (actual) | Pré-teste read-only, inventário local de hosts, plano desactivado, testes unitários |
| P1 | Portátil físico: chipset AP, Linux suportado, Ethernet, bateria, capacidade (2 docentes inicialmente), subnet e interface dedicadas |
| P2 | Confirmar quota/custo e perfil Mesh isolado; source IP + on-ramp positivos/negativos nos logs, DNS dedicado, precedência sem alterar Access; sem criar rotas de administração |
| P3 | Configuração local isolada e reversível (DHCP/DNS, hostapd, firewall scoped sem flush global, persistência e kill switch); política de destino real efectiva |
| P4 | iOS/Android com dados móveis desligados: login, sessão, notas/presenças, downloads; negar outras URLs, IP directo, SNI forjado, DNS alternativo, IPv6, QUIC, VPN, ECH, LAN administrativa e pares |
| P5 | Desligar Mesh/DNS/backend e reiniciar portátil: nenhum fail-open; validar rollback por presença física e continuidade da secretaria e SMS |
| P6 | Somente após aprovação do piloto: associação Wi-Fi sem modem, estado no Super Admin existente, intervalos >=5 min ou aproveitar presença; avaliar isolamento e revogação RLS, carga e custo |

Não publicar instalador, instalar SQL, adicionar serviços cloud, activar
políticas ou mergear automaticamente. Rollback do P0: remover os ficheiros
ou reverter o commit; não há alterações externas. P1-P5 exigem presença
física, equipamento dedicado e janela operacional; não alterar a sessão
AnyDesk nem as políticas globais. Rollback operacional planeado: desligar
AP, isolar cabo do portátil, desactivar apenas regras e nó do piloto,
preservar acesso da secretaria.

## Validação desta entrega

10 testes unittest locais com fixtures (sem hardware/Cloudflare write/API
KLASSE, sem SMS) cobrindo CIDR inválido, sobreposição, escopo, hostname,
drafts desactivados, inventário minimizado, ausência de AP/rotas, falhas e
plataforma não suportada. Workflow existente `klasse-connect-modem.yml`
executa unittest discovery em Windows e Ubuntu; não criar job novo.
Não executada homologação de rede, carga real ou instalação física.
Não alterados UI, writers, RPCs, RLS, migrações, pipeline ou SMS. UX
do diagnóstico: estado + checks + próxima acção; portal fora do P0.

Referências oficiais verificadas (20/12/2026):
- https://developers.cloudflare.com/learning-paths/secure-internet-traffic/connect-devices-networks/choose-on-ramp/
- https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-mesh/guides/run-mesh-on-linux/
- https://developers.cloudflare.com/cloudflare-one/traffic-controls/network-policies/
- https://developers.cloudflare.com/cloudflare-one/traffic-controls/http-policies/tls-decryption/

## Gateway local candidato (P3 parcial, offline)

`wifi_gateway.py render` gera um ruleset nftables candidato, por defeito `drop`,
sem o aplicar. Garante por construção: sem IPv6; DNS e DHCP do segmento apenas para
o resolvedor local; encaminhamento apenas wireless → Mesh em TCP/443; nenhum caminho
para o uplink (LAN escolar/ZTE); sem UDP a sair. `test_wifi_gateway.py` valida estes
invariantes e corre `nft -c` (validação de sintaxe, sem aplicar) quando `nft` existe.

Não cobre, e portanto não constitui prova de: controlo de destino (requer a política
Cloudflare e o resolvedor controlado, P4), NAT/source IP com o Mesh real, aplicação
no portátil, reversão e kill switch (P3 restante, com presença física).
