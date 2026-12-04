(() => {
  const LAYER_URL = 'https://mapas.serra.es.gov.br/server/rest/services/Hosted/PLA_Bairro/FeatureServer/0/query';
  const STORAGE_KEY = 'confiauto-serra-territorios-v2';
  const VITORIA_LAYER_URL = 'https://gis.vitoria.es.gov.br/arcgis/rest/services/Opendata/HubGeoweb/MapServer/32/query';
  const GEOBASES_WFS_URL = 'https://ide.geobases.es.gov.br/geoserver/ows';
  const CENTER = [-20.22, -40.34];
  try { localStorage.removeItem('confiauto-serra-territorios-v1'); } catch (e) { /* private browsing storage may be unavailable */ }
  const PALETTE = ['#2563eb','#e11d48','#059669','#7c3aed','#ea580c','#0891b2','#a16207','#db2777','#4d7c0f','#475569'];
  const ACTION_SHIFTS = ['Manhã','Tarde'];
  const ACTION_TYPES = ['Gestão','Prospecção Porta a Porta','Escritório / Funil de Vendas','Prospecção Digital','Ação Externa','Parcerias','Plantão','Outros'];
  let state = readState();
  let map, geoLayer, features = [], featureById = new Map(), currentArea = null, assignDraftTeamIds = new Set(), selectedColor = PALETTE[0], filter = 'all', search = '';
  let supabaseClient = null, currentUser = null, currentProfile = null, actionReports = [], selectedAreaIds = new Set(), reportDrafts = new Map(), profileCache = new Map(), reportsChannel = null, reportMarkers = null, accessNotice = '';
  let toastTimer;
  const $ = (id) => document.getElementById(id);

  function readState() {
    // Team and territory data come from Supabase after sign-in; do not expose
    // another user's cached team roster before authentication.
    return { teams: [], assignments: {} };
  }
  function save() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  function esc(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function assignedTeamIds(id) { const value=state.assignments[id];return Array.isArray(value)?value:(value?[value]:[]); }
  function colorFor(id) { const ids=assignedTeamIds(id);return state.teams.find(t=>ids.includes(t.id))?.color||null; }
  function assignedLabel(id) { return assignedTeamIds(id).map(teamId=>state.teams.find(t=>t.id===teamId)?.name).filter(Boolean).join(' + '); }
  function counts() { const c = {}; state.teams.forEach(t => c[t.id] = 0); Object.values(state.assignments).flatMap(value=>Array.isArray(value)?value:(value?[value]:[])).forEach(id=>{if(id in c)c[id]++;}); return c; }
  function toast(message) { const el=$('toast'); el.textContent=message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer=setTimeout(()=>el.classList.remove('show'),2400); }
  function localDateValue(date=new Date()) { const local=new Date(date.getTime()-date.getTimezoneOffset()*60000);return local.toISOString().slice(0,10); }

  function initMap() {
    map = L.map('map', { zoomControl:false, preferCanvas:true }).setView(CENTER, 11.1);
    L.control.zoom({position:'bottomright'}).addTo(map);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom:19, attribution:'© OpenStreetMap contributors' }).addTo(map);
    map.on('zoomend moveend', refreshLabels);
  }
  function featureId(feature) { return String(feature.properties?.area_id ?? feature.properties?.objectid ?? feature.properties?.OBJECTID ?? feature.id); }
  function featureName(feature) { return feature.properties?.tx_bairro || feature.properties?.TX_BAIRRO || feature.properties?.Bairro || feature.properties?.nome || 'Bairro'; }
  function municipalityName(feature) { return feature.properties?.municipio || 'Serra'; }
  function featurePlaceName(feature) { const name=featureName(feature),municipality=municipalityName(feature); return municipality==='Serra'?name:`${name} · ${municipality}`; }
  function layerStyle(feature) {
    const id=featureId(feature), color=colorFor(id), matches=matchesFilter(feature), hasReports=actionReports.some(report=>report.area_id===id);
    const dimmed = !matches;
    const selected=selectedAreaIds.has(id);
    return { color: selected?'#112b45':(color ? shade(color,-35) : (hasReports?'#168e6b':'#597487')), weight:selected?3.4:(color?2.2:(hasReports?2:1.55)), opacity:dimmed?.20:.96, fillColor:selected?'#16a879':(color || (hasReports?'#4bc59a':'#b9c8d1')), fillOpacity:selected?.66:(dimmed?.045:(color?.52:(hasReports?.46:.22))), className:'area-polygon' };
  }
  function shade(hex, amount) {
    const n=parseInt(hex.slice(1),16), r=Math.max(0,Math.min(255,(n>>16)+amount)),g=Math.max(0,Math.min(255,((n>>8)&255)+amount)),b=Math.max(0,Math.min(255,(n&255)+amount));
    return '#'+(1<<24|r<<16|g<<8|b).toString(16).slice(1);
  }
  function matchesFilter(feature) {
    const props=feature.properties||{}, haystack=[featureName(feature),municipalityName(feature),props.regiaoAdministrativa||''].join(' ').toLocaleLowerCase('pt-BR'), assigned=!!colorFor(featureId(feature));
    if(search && !haystack.includes(search.toLocaleLowerCase('pt-BR'))) return false;
    if(filter==='assigned' && !assigned) return false;
    if(filter==='unassigned' && assigned) return false;
    return true;
  }
  function onEachFeature(feature, layer) {
    const id=featureId(feature);
    layer.on({click:()=>currentProfile?.role==='admin'?openAssign(feature):toggleSelectedArea(feature), mouseover:e=>{e.target.setStyle({weight:2.5,fillOpacity:.68});e.target.bringToFront();}, mouseout:e=>geoLayer?.resetStyle(e.target)});
    featureById.set(id,layer);
  }
  async function loadNeighborhoods() {
    const serraParams = new URLSearchParams({where:'1=1',outFields:'objectid,tx_bairro',returnGeometry:'true',outSR:'4326',f:'geojson',geometryPrecision:'5'});
    const vitoriaParams = new URLSearchParams({where:'1=1',outFields:'OBJECTID,nome,regiaoAdministrativa',returnGeometry:'true',outSR:'4326',f:'geojson',geometryPrecision:'5'});
    const cariacicaParams = new URLSearchParams({service:'WFS',version:'2.0.0',request:'GetFeature',typeNames:'geonode:ijsn_limite_bairro_2020_UTF8',outputFormat:'application/json',CQL_FILTER:"municipio='Cariacica'",srsName:'EPSG:4326',propertyName:'the_geom,OBJECTID,nome,municipio,distrito'});
    const vilaVelhaParams = new URLSearchParams({service:'WFS',version:'2.0.0',request:'GetFeature',typeNames:'geonode:ijsn_limite_bairro_2020_UTF8',outputFormat:'application/json',CQL_FILTER:"municipio='Vila Velha'",srsName:'EPSG:4326',propertyName:'the_geom,OBJECTID,nome,municipio,distrito'});
    const requestLayer=async(url,params)=>{
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
      try {
        const response=await fetch(`${url}?${params.toString()}`,{headers:{Accept:'application/geo+json, application/json'},signal:controller.signal});
        if(!response.ok)throw new Error(`HTTP ${response.status}`);
        const data=await response.json();
        if(!data.features?.length)throw new Error('A camada não retornou bairros.');
        return data;
      } finally {clearTimeout(timeout);}
    };
    let serraData, vitoriaData, cariacicaData, vilaVelhaData, source='GeoJSON oficial incluído no app';
    try {
      const responses=await Promise.all(['serra','vitoria','cariacica','vila-velha'].map(city=>fetch(`./bairros-${city}.geojson`)));
      if(responses.some(response=>!response.ok))throw new Error('Arquivos municipais indisponíveis.');
      [serraData,vitoriaData,cariacicaData,vilaVelhaData]=await Promise.all(responses.map(response=>response.json()));
      if([serraData,vitoriaData,cariacicaData,vilaVelhaData].some(data=>!data.features?.length))throw new Error('Arquivos municipais sem bairros.');
    } catch(localError) {
      console.warn('GeoJSON local indisponível; consultando as camadas oficiais dos municípios.',localError);
      try {
        [serraData,vitoriaData,cariacicaData,vilaVelhaData]=await Promise.all([requestLayer(LAYER_URL,serraParams),requestLayer(VITORIA_LAYER_URL,vitoriaParams),requestLayer(GEOBASES_WFS_URL,cariacicaParams),requestLayer(GEOBASES_WFS_URL,vilaVelhaParams)]);
        source='camadas oficiais municipais e do GEOBASES/IJSN';
      } catch(remoteError) {
        $('mapLoading').innerHTML='<span class="error-mark">!</span><span>Não foi possível carregar o mapa de bairros. Verifique sua conexão e tente atualizar.</span>';
        $('coverageLabel').textContent='Mapa indisponível';
        $('areaList').innerHTML='<div class="empty-list">Não foi possível carregar os arquivos locais nem as camadas oficiais dos quatro municípios. Recarregue com conexão à internet.</div>';
        console.error('Erro carregando bairros metropolitanos:',localError,remoteError);
        return;
      }
    }
    const serraFeatures=serraData.features.filter(f=>f.geometry).map(f=>({...f,properties:{...f.properties,municipio:'Serra'}}));
    const vitoriaFeatures=vitoriaData.features.filter(f=>f.geometry).map(f=>({...f,properties:{...f.properties,area_id:`vitoria-${f.properties?.OBJECTID??f.properties?.objectid??f.id}`,municipio:'Vitória',tx_bairro:f.properties?.nome||f.properties?.tx_bairro||'Bairro'}}));
    const cariacicaFeatures=cariacicaData.features.filter(f=>f.geometry).map(f=>({...f,properties:{...f.properties,area_id:`cariacica-${f.properties?.OBJECTID??f.properties?.objectid??f.id}`,municipio:'Cariacica'}}));
    const vilaVelhaFeatures=vilaVelhaData.features.filter(f=>f.geometry).map(f=>({...f,properties:{...f.properties,area_id:`vila-velha-${f.properties?.OBJECTID??f.properties?.objectid??f.id}`,municipio:'Vila Velha'}}));
    features=[...serraFeatures,...vitoriaFeatures,...cariacicaFeatures,...vilaVelhaFeatures];
    geoLayer=L.geoJSON({type:'FeatureCollection',features},{style:layerStyle,onEachFeature}).addTo(map);
    map.fitBounds(geoLayer.getBounds(),{padding:[28,28],maxZoom:11});
    $('mapLoading').classList.add('hidden');
    $('coverageLabel').textContent='402 áreas · 4 municípios';
    $('coverageLabel').title=`402 polígonos oficiais: Serra (129 bairros + Área Rural), Vitória (80), Cariacica (100) e Vila Velha (92). Fonte: ${source}; limites de Cariacica e Vila Velha conforme IJSN/GEOBASES 2020.`;
    renderAreas(); renderTeams(); renderStats(); refreshLabels();
  }
  let labelFrame = 0;
  function refreshLabels() {
    if(!geoLayer) return;
    const zoom=map.getZoom(), show=zoom>=11;
    geoLayer.eachLayer(layer=>{
      if(!show){layer.unbindTooltip();return;}
      if(!layer.getTooltip()) layer.bindTooltip(esc(featureName(layer.feature)),{permanent:true,direction:'center',className:'area-label',opacity:.96});
      layer.openTooltip();
    });
    if(!show)return;
    cancelAnimationFrame(labelFrame);
    labelFrame=requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const mapRect=$('map').getBoundingClientRect(), occupied=[];
      const candidates=[...document.querySelectorAll('.leaflet-tooltip.area-label')].map(element=>({element,name:element.textContent,assigned:!!colorFor([...featureById.entries()].find(([,layer])=>layer.getTooltip()?.getElement()===element)?.[0])}));
      candidates.sort((a,b)=>Number(b.assigned)-Number(a.assigned) || a.name.length-b.name.length);
      candidates.forEach(({element})=>{
        const rect=element.getBoundingClientRect();
        const outside=rect.right<mapRect.left || rect.left>mapRect.right || rect.bottom<mapRect.top || rect.top>mapRect.bottom;
        const collision=zoom<13 && occupied.some(r=>rect.left<r.right+3 && rect.right+3>r.left && rect.top<r.bottom+2 && rect.bottom+2>r.top);
        element.style.display=outside || collision?'none':'';
        if(!outside && !collision) occupied.push(rect);
      });
    }));
  }
  function renderStats() {
    const assigned=Object.keys(state.assignments).filter(id=>featureById.has(id)).length;
    $('assignedCount').textContent=assigned;
    $('teamCount').textContent=state.teams.length;
    $('areaTotal').textContent=features.length;
    const pct=features.length?Math.round(assigned/features.length*100):0;
    $('coverageLabel').title=`${pct}% dos bairros já distribuídos`;
  }
  function renderTeams() {
    const countsByTeam=counts();
    $('teamList').innerHTML=state.teams.length?state.teams.map(t=>{
      const reps=(t.reps||[]).filter(Boolean);
      const canEdit=currentProfile?.role==='supervisor'&&t.supervisor_id===currentUser?.id;
      return `<article class="team-card"><div class="team-card-head"><i class="team-color" style="--team-color:${esc(t.color)}"></i><span class="team-name" title="${esc(t.name)}">${esc(t.name)}</span><span class="team-area-count">${countsByTeam[t.id]||0} bairros</span>${canEdit?`<button class="team-edit" data-edit-team="${esc(t.id)}" title="Editar ${esc(t.name)}" aria-label="Editar equipe">···</button>`:''}</div><div class="team-reps">${reps.length?esc(reps.join(' · ')):'Cadastre os consultores desta equipe'}</div>${canEdit?`<button class="team-manage-consultants" type="button" data-manage-consultants="${esc(t.id)}">Gerenciar consultores <span>${reps.length}</span></button>`:''}</article>`;
    }).join(''):'<div class="empty-teams">Adicione uma equipe para começar a distribuir os bairros.</div>';
    $('teamCount').textContent=state.teams.length;
    $('addTeamBtn').hidden=!(currentProfile?.role==='supervisor'&&!state.teams.some(t=>t.supervisor_id===currentUser?.id));
    $('resetBtn').hidden=true;$('exportBtn').hidden=currentProfile?.role!=='admin';
    $('legendItems').innerHTML=state.teams.map(t=>`<div class="legend-team"><i style="background:${esc(t.color)}"></i><span>${esc(t.name)}</span></div>`).join('') || '<div class="legend-team">Cadastre equipes para ver as cores.</div>';
    document.querySelectorAll('[data-edit-team]').forEach(btn=>btn.addEventListener('click',()=>openTeamDialog(btn.dataset.editTeam)));
    document.querySelectorAll('[data-manage-consultants]').forEach(btn=>btn.addEventListener('click',()=>openConsultantDialog(btn.dataset.manageConsultants)));
  }
  function renderAreas() {
    const sorted=[...features].sort((a,b)=>municipalityName(a).localeCompare(municipalityName(b),'pt-BR')||featureName(a).localeCompare(featureName(b),'pt-BR'));
    const visible=sorted.filter(matchesFilter);
    $('areaList').innerHTML=visible.length?visible.map(f=>{
      const id=featureId(f), color=colorFor(id), assignee=assignedLabel(id);
      const reports=actionReports.filter(report=>report.area_id===id).length, selected=selectedAreaIds.has(id);
      return `<button class="area-item ${color?'assigned':''} ${selected?'area-selected':''} ${reports?'has-report':''}" data-area-id="${esc(id)}" style="--area-color:${esc(color||'#d7dfe5')}" title="Abrir ${esc(featurePlaceName(f))} no mapa"><i class="area-status"></i><span class="area-name">${esc(featureName(f))}</span><span class="area-city">${esc(municipalityName(f))}</span>${reports?`<span class="area-report-count">${reports}</span>`:''}${assignee?`<span class="area-assignee">${esc(assignee)}</span>`:''}</button>`;
    }).join(''):'<div class="empty-list">Nenhum bairro encontrado neste filtro.</div>';
    document.querySelectorAll('[data-area-id]').forEach(btn=>btn.addEventListener('click',()=>{
      const f=features.find(x=>featureId(x)===btn.dataset.areaId); if(!f)return;
      const layer=featureById.get(btn.dataset.areaId); if(layer){map.fitBounds(layer.getBounds(),{maxZoom:14}); setTimeout(()=>currentProfile?.role==='admin'?openAssign(f):toggleSelectedArea(f),220);}
    }));
  }
  function repaint() {
    if(geoLayer) geoLayer.setStyle(layerStyle);
    renderTeams();renderAreas();renderStats();refreshLabels();
  }
  function openAssign(feature) {
    if(currentProfile?.role!=='admin')return;
    currentArea=feature; const id=featureId(feature);assignDraftTeamIds=new Set(assignedTeamIds(id));
    $('dialogArea').textContent=featurePlaceName(feature);
    $('teamChoices').innerHTML=state.teams.map(t=>`<button class="team-choice ${assignDraftTeamIds.has(t.id)?'selected':''}" type="button" data-assign-team="${esc(t.id)}"><i style="background:${esc(t.color)}"></i><span>${esc(t.name)}</span><small>${(counts()[t.id]||0)} bairros</small></button>`).join('') || '<div class="empty-list">Nenhuma equipe cadastrada.</div>';
    document.querySelectorAll('[data-assign-team]').forEach(btn=>btn.addEventListener('click',()=>{
      const teamId=btn.dataset.assignTeam;if(assignDraftTeamIds.has(teamId))assignDraftTeamIds.delete(teamId);else assignDraftTeamIds.add(teamId);
      btn.classList.toggle('selected',assignDraftTeamIds.has(teamId));
    }));
    $('unassignBtn').style.visibility=assignDraftTeamIds.size?'visible':'hidden';
    $('unassignBtn').onclick=()=>{assignDraftTeamIds.clear();saveAreaAssignments(feature);};
    $('assignDialog').showModal();
  }
  async function saveAreaAssignments(feature=currentArea) {
    if(!feature||currentProfile?.role!=='admin')return;
    const areaId=featureId(feature),areaName=featurePlaceName(feature),previous=new Set(assignedTeamIds(areaId)),next=assignDraftTeamIds;
    const added=[...next].filter(teamId=>!previous.has(teamId)),removed=[...previous].filter(teamId=>!next.has(teamId));
    if(added.length){
      const {error}=await supabaseClient.from('area_team_assignments').insert(added.map(team_id=>({area_id:areaId,area_name:areaName,team_id,assigned_by:currentUser.id})));
      if(error){toast(`Não foi possível atribuir as equipes: ${error.message}`);return;}
    }
    if(removed.length){
      const {error}=await supabaseClient.from('area_team_assignments').delete().eq('area_id',areaId).in('team_id',removed);
      if(error){toast(`Não foi possível atualizar as equipes: ${error.message}`);return;}
    }
    const {error}=await loadAssignmentsFromBackend();
    if(error){toast(`As equipes foram salvas, mas não foi possível atualizar o mapa: ${error.message}`);return;}
    $('assignDialog').close();repaint();toast(next.size?`${next.size} equipes atribuídas a ${areaName}.`:`Equipes removidas de ${areaName}.`);
  }
  function openTeamDialog(id=null) {
    const team=state.teams.find(t=>t.id===id); $('teamDialogTitle').textContent=team?'Editar equipe':'Criar minha equipe';
    $('teamIdInput').value=team?.id||''; $('teamNameInput').value=team?.name||''; $('teamRepInput').value=(team?.reps||[]).join('\n'); selectedColor=team?.color||PALETTE[state.teams.length%PALETTE.length];
    $('colorChoices').innerHTML=PALETTE.map(c=>`<button type="button" class="color-choice ${c===selectedColor?'active':''}" data-color="${c}" style="background:${c}" aria-label="Selecionar cor ${c}"></button>`).join('');
    document.querySelectorAll('[data-color]').forEach(btn=>btn.addEventListener('click',()=>{selectedColor=btn.dataset.color;document.querySelectorAll('[data-color]').forEach(b=>b.classList.toggle('active',b.dataset.color===selectedColor));}));
    $('teamDialog').showModal();
    setTimeout(()=>$('teamNameInput').focus(),50);
  }
  function appendConsultantRow(value='') {
    const row=document.createElement('div');row.className='consultant-row';
    row.innerHTML=`<input class="text-field" type="text" maxlength="100" placeholder="Nome do consultor" aria-label="Nome do consultor" value="${esc(value)}"><button class="consultant-remove" type="button" aria-label="Remover consultor" title="Remover consultor">Remover</button>`;
    row.querySelector('.consultant-remove').addEventListener('click',()=>row.remove());
    $('consultantRows').append(row);
    row.querySelector('input').focus();
  }
  function openConsultantDialog(teamId) {
    const team=state.teams.find(t=>t.id===teamId);
    if(!team||currentProfile?.role!=='supervisor'||team.supervisor_id!==currentUser?.id)return;
    $('consultantTeamId').value=teamId;$('consultantRows').replaceChildren();
    (team.reps||[]).forEach(name=>appendConsultantRow(name));
    if(!(team.reps||[]).length)appendConsultantRow();
    $('consultantDialog').showModal();
    $('consultantRows').querySelector('input')?.focus();
  }
  async function saveConsultants(event) {
    event.preventDefault();
    const teamId=$('consultantTeamId').value,team=state.teams.find(t=>t.id===teamId);
    if(!team||currentProfile?.role!=='supervisor'||team.supervisor_id!==currentUser?.id)return;
    const names=[...$('consultantRows').querySelectorAll('input')].map(input=>input.value.trim()).filter(Boolean);
    const unique=[...new Map(names.map(name=>[name.toLocaleLowerCase('pt-BR'),name])).values()];
    const {error}=await supabaseClient.from('teams').update({consultants:unique}).eq('id',teamId).eq('supervisor_id',currentUser.id);
    if(error){toast(`Não foi possível salvar os consultores: ${error.message}`);return;}
    await loadTeamsFromBackend();$('consultantDialog').close();renderTeams();renderRolePanels([]);toast('Lista de consultores atualizada.');
  }
  function exportCsv() {
    if(!features.length){toast('Carregue os bairros antes de exportar.');return;}
    const rows=[['Município','Bairro','Equipe','Cor','Consultores'],...features.flatMap(f=>{
      const teams=state.teams.filter(team=>assignedTeamIds(featureId(f)).includes(team.id));
      return teams.length?teams.map(t=>[municipalityName(f),featureName(f),t.name,t.color,(t.reps||[]).join('; ')]):[[municipalityName(f),featureName(f),'','','']];
    })];
    const csv='\ufeff'+rows.map(row=>row.map(v=>'"'+String(v).replaceAll('"','""')+'"').join(';')).join('\r\n');
    const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='confiauto-divisao-serra.csv';a.click();URL.revokeObjectURL(url);toast('Arquivo CSV exportado.');
  }
  function exportDailyReport() {
    const date=$('reportDateFilter').value;
    if(!date){toast('Escolha uma data para extrair o relatório diário.');$('reportDateFilter').focus();return;}
    const rows=actionReports.filter(report=>report.action_date===date);
    if(!rows.length){toast('Não há programações registradas nesta data.');return;}
    const safe=value=>{const text=String(value??'');return '"'+(/^[=+\-@]/.test(text)?"'":"")+text.replaceAll('"','""')+'"';};
    const headers=['Data','Município','Bairro / região','Supervisor','Equipe','Consultor','Turno','Tipo da ação','Compromisso de contratos','Compromisso de cotações','Ação planejada','Observação'];
    const records=rows.map(report=>{
      const feature=features.find(item=>featureId(item)===report.area_id),team=state.teams.find(item=>item.id===report.team_id)||state.teams.find(item=>item.id===report.profile?.team_id);
      return [new Date(`${date}T12:00:00`).toLocaleDateString('pt-BR'),municipalityName(feature||{}),report.area_name,report.profile?.full_name||'Supervisor',team?.name||'Sem equipe',report.consultant_name||(report.consultants||[]).join(', '),report.action_shift||'',report.action_type||'',report.contracts_target??'',report.quotes_target??'',report.action_plan||'',report.observation||''];
    });
    const totalContracts=rows.reduce((sum,report)=>sum+Number(report.contracts_target||0),0),totalQuotes=rows.reduce((sum,report)=>sum+Number(report.quotes_target||0),0);
    records.push(['TOTAL DO DIA','','','','','','','', ''+totalContracts,''+totalQuotes,'','']);
    const csv='\ufeff'+[headers,...records].map(row=>row.map(safe).join(';')).join('\r\n');
    const blob=new Blob([csv],{type:'text/csv;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`confiauto-relatorio-diario-${date}.csv`;a.click();URL.revokeObjectURL(url);toast(`Relatório diário extraído: ${rows.length} bairros.`);
  }
  async function exportMonthlyReport() {
    if(currentProfile?.role!=='admin')return;
    const month=$('monthlyReportMonth').value;
    if(!/^\d{4}-\d{2}$/.test(month)){toast('Escolha o mês do planejamento mensal.');$('monthlyReportMonth').focus();return;}
    const [year,monthNumber]=month.split('-').map(Number),start=`${month}-01`,end=new Date(Date.UTC(year,monthNumber,1)).toISOString().slice(0,10);
    const button=$('exportMonthlyReport');button.disabled=true;button.textContent='Preparando arquivo…';
    try {
      const profilesRequest=supabaseClient.from('profiles').select('user_id,full_name,role,team_id').order('full_name');
      const monthlyRows=[];
      for(let offset=0;;offset+=1000){
        const {data,error}=await supabaseClient.from('action_reports').select('*').gte('action_date',start).lt('action_date',end).order('action_date',{ascending:true}).order('created_at',{ascending:true}).range(offset,offset+999);
        if(error)throw error;
        monthlyRows.push(...(data||[]));if((data||[]).length<1000)break;
      }
      const {data:profiles,error:profilesError}=await profilesRequest;if(profilesError)throw profilesError;
      const profileById=new Map(profiles.map(profile=>[profile.user_id,profile]));
      const byTeam=new Map(state.teams.map(team=>[team.id,[]]));
      monthlyRows.forEach(report=>{
        const profile=profileById.get(report.supervisor_id),teamId=report.team_id||profile?.team_id||'sem-equipe';
        if(!byTeam.has(teamId))byTeam.set(teamId,[]);
        byTeam.get(teamId).push({...report,profile,team:state.teams.find(team=>team.id===teamId)});
      });
      if(!monthlyRows.length){toast('Não há compromissos cadastrados nesse mês para exportar.');return;}
      const escXml=value=>String(value??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
      const safeSheet=(name,used)=>{let base=String(name||'Sem equipe').replace(/[\\/?*\[\]:]/g,' ').trim().slice(0,31)||'Equipe',candidate=base,i=2;while(used.has(candidate.toLowerCase())){const suffix=` (${i++})`;candidate=base.slice(0,31-suffix.length)+suffix;}used.add(candidate.toLowerCase());return candidate;};
      const serialDate=date=>{const [y,m,d]=date.split('-').map(Number);return Math.floor(Date.UTC(y,m-1,d)/86400000)+25569;};
      const weekOfMonth=date=>{const day=Number(date.slice(8,10)),firstWeekday=new Date(Date.UTC(year,monthNumber-1,1)).getUTCDay();return Math.ceil((day+((firstWeekday+6)%7))/7);};
      const dayLabel=date=>new Intl.DateTimeFormat('pt-BR',{weekday:'short',timeZone:'UTC'}).format(new Date(`${date}T12:00:00Z`)).replace('.','');
      const makeCell=(value,type='String',style='')=>value===''||value==null?'<Cell/>':`<Cell${style?` ss:StyleID="${style}"`:''}><Data ss:Type="${type}">${escXml(value)}</Data></Cell>`;
      const makeRow=(values,style='')=>`<Row${style?` ss:StyleID="${style}"`:''}>${values.map(cell=>Array.isArray(cell)?makeCell(cell[0],cell[1],cell[2]):makeCell(cell)).join('')}</Row>`;
      const xmlHeader='<?xml version="1.0"?><Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:html="http://www.w3.org/TR/REC-html40"><Styles><Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Center"/><Font ss:FontName="Aptos" ss:Size="10" ss:Color="#20384D"/></Style><Style ss:ID="Title"><Font ss:FontName="Aptos Display" ss:Size="16" ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#123B5A" ss:Pattern="Solid"/><Alignment ss:Vertical="Center"/></Style><Style ss:ID="Sub"><Font ss:Size="9" ss:Color="#64788A"/><Interior ss:Color="#F1F5F8" ss:Pattern="Solid"/><Alignment ss:WrapText="1" ss:Vertical="Center"/></Style><Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#2476AE" ss:Pattern="Solid"/><Alignment ss:WrapText="1" ss:Vertical="Center"/></Style><Style ss:ID="Num"><NumberFormat ss:Format="0"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style><Style ss:ID="Date"><NumberFormat ss:Format="dd/mm/yyyy"/><Alignment ss:Horizontal="Center" ss:Vertical="Center"/></Style><Style ss:ID="Total"><Font ss:Bold="1" ss:Color="#123B5A"/><Interior ss:Color="#E2F2EA" ss:Pattern="Solid"/><NumberFormat ss:Format="0"/></Style></Styles>';
      const names=new Set(['visão gerencial']),sheets=[];
      const teamEntries=[...byTeam.entries()].sort((a,b)=>(a[1][0]?.team?.name||'Sem equipe').localeCompare(b[1][0]?.team?.name||'Sem equipe','pt-BR'));
      const summaryRows=[['Equipe','Supervisor(es)','Compromissos','Cotações projetadas','Vendas projetadas',...Array.from({length:6},(_,i)=>[`Semana ${i+1} · cotações`,`Semana ${i+1} · vendas`]).flat()]];
      for(const [teamId,items] of teamEntries){
        const team=items[0]?.team,teamName=team?.name||'Sem equipe';
        const supervisorNames=[...new Set(items.map(item=>item.profile?.full_name).filter(Boolean))].join(', ');
        const sheetName=safeSheet(teamName,names),headers=['Data','Dia','Semana','Município / regional','Supervisor','Turno','Local / bairro','Consultor','Ação / estratégia planejada','Tipo da ação','Cotações projetadas','Vendas projetadas','Observação'];
        const body=items.map(item=>{
          const date=item.action_date||'',feature=features.find(f=>featureId(f)===item.area_id),municipality=feature?municipalityName(feature):((item.area_name||'').split(' · ').at(-1)||''),area=feature?featurePlaceName(feature):item.area_name;
          return [[serialDate(date),'Number','Date'],dayLabel(date),weekOfMonth(date),municipality,item.profile?.full_name||'Supervisor',item.action_shift||'',area,item.consultant_name||(item.consultants||[]).join(', '),item.action_plan||'',item.action_type||'', [Number(item.quotes_target||0),'Number','Num'],[Number(item.contracts_target||0),'Number','Num'],item.observation||''];
        });
        const totalQuotes=items.reduce((sum,item)=>sum+Number(item.quotes_target||0),0),totalSales=items.reduce((sum,item)=>sum+Number(item.contracts_target||0),0);
        const rows=[makeRow([`CONFIAUTO · PLANEJAMENTO COMERCIAL MENSAL · ${teamName}`],'Title'),makeRow([`Padrão Davi · ${month} · ${supervisorNames||'Supervisor não informado'}`],'Sub'),makeRow(['Compromissos antigos, feitos antes da inclusão dos campos, podem estar sem turno e tipo de ação. Vendas projetadas correspondem ao compromisso individual de contratos.'],'Sub'),makeRow(headers,'Header'),...body.map(values=>makeRow(values)),makeRow(['TOTAL DA EQUIPE','','','','','','','','','',[totalQuotes,'Number','Total'],[totalSales,'Number','Total'],''],'Total')];
        sheets.push(`<Worksheet ss:Name="${escXml(sheetName)}"><Table>${rows.join('')}</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>4</SplitHorizontal><TopRowBottomPane>4</TopRowBottomPane><ActivePane>2</ActivePane></WorksheetOptions></Worksheet>`);
        const weekly=Array.from({length:6},(_,i)=>items.filter(item=>weekOfMonth(item.action_date)===i+1));
        summaryRows.push([teamName,supervisorNames,items.length,totalQuotes,totalSales,...weekly.flatMap(rows=>[rows.reduce((sum,item)=>sum+Number(item.quotes_target||0),0),rows.reduce((sum,item)=>sum+Number(item.contracts_target||0),0)])]);
      }
      const totals=summaryRows.slice(1).reduce((acc,row)=>{for(let i=2;i<row.length;i++)acc[i]=(acc[i]||0)+Number(row[i]||0);return acc;},{});
      summaryRows.push(['TOTAL REGIONAL','',totals[2]||0,totals[3]||0,totals[4]||0,...Array.from({length:12},(_,i)=>totals[i+5]||0)]);
      const summarySheet=`<Worksheet ss:Name="Visão gerencial"><Table>${makeRow(['CONFIAUTO · VISÃO GERENCIAL MENSAL · PADRÃO DAVI'],'Title')}${makeRow([`Mês de referência: ${month} · totais consolidados por equipe`],'Sub')}${makeRow(summaryRows[0],'Header')}${summaryRows.slice(1).map((row,index)=>makeRow(row.map((value,column)=>column>=2?[value,'Number',index===summaryRows.length-2?'Total':'Num']:value),index===summaryRows.length-2?'Total':'')).join('')}</Table><WorksheetOptions xmlns="urn:schemas-microsoft-com:office:excel"><FreezePanes/><FrozenNoSplit/><SplitHorizontal>3</SplitHorizontal><TopRowBottomPane>3</TopRowBottomPane><ActivePane>2</ActivePane></WorksheetOptions></Worksheet>`;
      const workbook=`${xmlHeader}<Worksheet ss:Name="Visão gerencial">${summarySheet.split('<Worksheet ss:Name="Visão gerencial">')[1].split('</Worksheet>')[0]}</Worksheet>${sheets.join('')}</Workbook>`;
      const blob=new Blob([workbook],{type:'application/vnd.ms-excel;charset=utf-8'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`confiauto-planejamento-mensal-padrao-davi-${month}.xls`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
      toast(`Padrão Davi extraído com ${teamEntries.length} equipes e ${monthlyRows.length} compromissos.`);
    } catch(error){console.error(error);toast('Não foi possível extrair o planejamento mensal. Tente novamente.');}
    finally{button.disabled=false;button.textContent='Extrair padrão Davi';}
  }
  function backendConfigured() {
    const cfg=window.CONFIAUTO_SUPABASE_CONFIG||{};
    return !!(window.supabase?.createClient && /^https:\/\/[a-z0-9-]+\.supabase\.co$/i.test(cfg.url||'') && cfg.anonKey && !cfg.anonKey.includes('COLE_'));
  }
  function showAuth(message='') {
    $('loginMessage').textContent=message||accessNotice||'Entre com seu e-mail e senha.'; $('loginError').textContent='';
    $('loginError').classList.remove('is-success');
    if(!$('loginDialog').open) $('loginDialog').showModal();
  }
  function initials(name='') { return name.trim().split(/\s+/).slice(0,2).map(part=>part[0]||'').join('').toUpperCase()||'C'; }
  function avatarMarkup(profile,size='') {
    const url=profile?.avatar_url;
    return url?`<img class="profile-avatar ${size}" src="${esc(url)}" alt="Foto de ${esc(profile.full_name||'usuário')}">`:`<span class="profile-avatar avatar-fallback ${size}">${esc(initials(profile?.full_name))}</span>`;
  }
  async function resolveAvatar(profile) {
    if(!profile?.avatar_path)return profile;
    if(!profileCache.has(profile.avatar_path)) {
      const {data}=await supabaseClient.storage.from('profile-photos').createSignedUrl(profile.avatar_path,3600);
      profileCache.set(profile.avatar_path,data?.signedUrl||'');
    }
    return {...profile,avatar_url:profileCache.get(profile.avatar_path)};
  }
  async function renderAccount() {
    if(!currentUser||!currentProfile){$('authArea').innerHTML='';return;}
    const profile=await resolveAvatar(currentProfile);
    const roleLabel=profile.role==='admin'?'Administrador':profile.role==='consultant'?'Consultor':'Supervisor';
    $('authArea').innerHTML=`<label class="profile-photo-button" title="Alterar foto de perfil">${avatarMarkup(profile)}<input id="profilePhotoInput" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Alterar foto de perfil"></label><div class="profile-caption"><strong>${esc(profile.full_name)}</strong><span>${roleLabel}${profile.role==='admin'?'':` · ${esc(state.teams.find(t=>t.id===profile.team_id)?.name||'Sem equipe')}`}</span></div><button id="changePasswordBtn" class="button button-quiet logout-button" type="button">Senha</button><button id="logoutBtn" class="button button-quiet logout-button" type="button">Sair</button>`;
    $('logoutBtn').addEventListener('click',async()=>{await supabaseClient.auth.signOut();});
    $('changePasswordBtn').addEventListener('click',()=>$('passwordDialog').showModal());
    $('profilePhotoInput').addEventListener('change',uploadProfilePhoto);
  }
  async function loadProfiles() {
    const {data,error}=await supabaseClient.from('profiles').select('user_id,full_name,role,team_id,avatar_path').order('full_name');
    if(error)throw error;
    return Promise.all((data||[]).map(resolveAvatar));
  }
  async function loadTeamsFromBackend() {
    const {data,error}=await supabaseClient.from('teams').select('id,name,color,supervisor_id,consultants').order('name');
    if(error)throw error;
    state.teams=(data||[]).map(team=>({...team,reps:team.consultants||[]}));
    save();
  }
  async function loadAssignmentsFromBackend() {
    const {data,error}=await supabaseClient.from('area_team_assignments').select('area_id,team_id');
    if(error)return {error};
    const assignments={};(data||[]).forEach(row=>(assignments[row.area_id]??=[]).push(row.team_id));
    state.assignments=assignments;save();return {error:null};
  }
  function renderSupervisorList(profiles) {
    $('supervisorList').innerHTML=profiles.filter(p=>p.role==='supervisor').map(profile=>{
      const team=state.teams.find(t=>t.id===profile.team_id);
      return `<article class="supervisor-card">${avatarMarkup(profile,'small')}<div><strong>${esc(profile.full_name)}</strong><span>Supervisor · ${esc(team?.name||'Sem equipe')}</span></div></article>`;
    }).join('')||'<div class="empty-list">Nenhum usuário de equipe cadastrado.</div>';
  }
  async function refreshReports() {
    if(!currentProfile||!supabaseClient)return;
    let query=supabaseClient.from('action_reports').select('*').order('action_date',{ascending:false}).order('created_at',{ascending:false}).limit(500);
    if(currentProfile.role!=='admin')query=query.eq('supervisor_id',currentUser.id);
    const date=$('reportDateFilter')?.value;
    if(date)query=query.eq('action_date',date);
    const [{data,error},profiles]=await Promise.all([query,loadProfiles()]);
    if(error){console.error(error);toast('Não foi possível atualizar os relatos.');return;}
    const profileById=new Map(profiles.map(p=>[p.user_id,p]));
    actionReports=(data||[]).map(report=>({...report,profile:profileById.get(report.supervisor_id)}));
    renderReportFeed(); renderAreas(); renderMapReports();
    if(geoLayer)geoLayer.setStyle(layerStyle);
  }
  function renderReportFeed() {
    const feed=$('reportFeed'); if(!feed)return;
    if(!actionReports.length){feed.innerHTML='<div class="empty-list">Nenhuma ação registrada para este período.</div>';return;}
    feed.innerHTML=actionReports.map(report=>{
      const team=state.teams.find(t=>t.id===report.team_id)||state.teams.find(t=>t.id===report.profile?.team_id);
      const names=report.consultant_name||(report.consultants||[]).join(', ')||'Sem consultor informado';
      const commitments=report.contracts_target!=null||report.quotes_target!=null?`<span class="report-consultants">Meta: ${Number(report.contracts_target||0)} contratos · ${Number(report.quotes_target||0)} cotações</span>`:'';
      const actionMeta=[report.action_shift,report.action_type].filter(Boolean).join(' · ');
      return `<button class="report-card" type="button" data-report-id="${esc(report.id)}"><span class="report-card-top"><strong>${esc(report.area_name)}</strong><time>${esc(new Date(`${report.action_date}T12:00:00`).toLocaleDateString('pt-BR'))}</time></span><span class="report-person">${esc(team?.name||'Sem equipe')} · Resp.: ${esc(report.profile?.full_name||'Supervisor')}</span><span class="report-consultants"><b>Consultor:</b> ${esc(names)}</span>${actionMeta?`<span class="report-consultants"><b>${esc(actionMeta)}</b></span>`:''}${commitments}${report.action_plan?`<span class="report-observation"><b>Ação:</b> ${esc(report.action_plan)}</span>`:''}${report.observation?`<span class="report-observation">${esc(report.observation)}</span>`:''}</button>`;
    }).join('');
    feed.querySelectorAll('[data-report-id]').forEach(btn=>btn.addEventListener('click',()=>openReportDetail(actionReports.find(r=>r.id===btn.dataset.reportId))));
  }
  function renderMapReports() {
    if(!map)return;
    if(!reportMarkers)reportMarkers=L.layerGroup().addTo(map);
    reportMarkers.clearLayers();
    const newestByArea=new Map();
    actionReports.forEach(report=>{
      const entry=newestByArea.get(report.area_id)||{report,count:0};entry.count++;
      if(`${report.action_date}-${report.created_at}`>`${entry.report.action_date}-${entry.report.created_at}`)entry.report=report;
      newestByArea.set(report.area_id,entry);
    });
    newestByArea.forEach(({report,count})=>{
      const layer=featureById.get(report.area_id);if(!layer)return;
      const date=new Date(`${report.action_date}T12:00:00`).toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'});
      const consultant=report.consultant_name||(report.consultants||[]).join(', ')||'Atividade';
      const marker=L.marker(layer.getBounds().getCenter(),{keyboard:true,icon:L.divIcon({className:'',iconSize:[112,34],iconAnchor:[56,17],html:`<button class="activity-map-chip" type="button" title="${esc(report.area_name)} · ${esc(date)} · ${esc(count)} compromissos: ${esc(consultant)}"><span>${esc(date)}</span><b>${count>1?count:esc(consultant.split(/\s+/).slice(0,2).map(x=>x[0]||'').join('').toUpperCase())}</b></button>`})});
      marker.on('click',()=>openReportDetail(report));
      marker.addTo(reportMarkers);
    });
  }
  function openReportDetail(report) {
    if(!report)return;
    const team=state.teams.find(t=>t.id===report.team_id)||state.teams.find(t=>t.id===report.profile?.team_id);
    $('reportDetailArea').textContent=report.area_name;
    const consultant=report.consultant_name||(report.consultants||[]).join(', ');
    $('reportDetailBody').innerHTML=`<div class="detail-line"><span>Data da atividade</span><strong>${esc(new Date(`${report.action_date}T12:00:00`).toLocaleDateString('pt-BR'))}</strong></div><div class="detail-line"><span>Consultor</span><strong>${esc(consultant||'—')}</strong></div><div class="detail-line"><span>Equipe</span><strong>${esc(team?.name||'Sem equipe')}</strong></div><div class="detail-line"><span>Registrado por</span><strong>${esc(report.profile?.full_name||'—')}</strong></div>${report.action_shift?`<div class="detail-line"><span>Turno</span><strong>${esc(report.action_shift)}</strong></div>`:''}${report.action_type?`<div class="detail-line"><span>Tipo da ação</span><strong>${esc(report.action_type)}</strong></div>`:''}${report.contracts_target!=null?`<div class="detail-line"><span>Compromisso de contratos</span><strong>${Number(report.contracts_target)}</strong></div>`:''}${report.quotes_target!=null?`<div class="detail-line"><span>Compromisso de cotações</span><strong>${Number(report.quotes_target)}</strong></div>`:''}${report.action_plan?`<div class="detail-block"><span>Ação programada para o dia</span><p>${esc(report.action_plan)}</p></div>`:''}${report.observation?`<div class="detail-block"><span>Observação para o gerente</span><p>${esc(report.observation)}</p></div>`:''}`;
    $('reportDetailDialog').showModal();
  }
  function renderRolePanels(profiles=[]) {
    const supervisor=currentProfile?.role==='supervisor';
    const consultant=currentProfile?.role==='consultant';
    $('supervisorList').previousElementSibling.hidden=currentProfile?.role!=='admin';
    $('supervisorList').hidden=currentProfile?.role!=='admin';
    $('fieldActions').hidden=!(supervisor||consultant);
    $('managerReports').hidden=currentProfile?.role!=='admin';
    if(currentProfile?.role==='admin'){
      $('managerReports').hidden=false;
      $('fieldHelp').textContent='';
      renderSupervisorList(profiles);
    } else if(supervisor) {
      $('fieldHelp').textContent=currentProfile.team_id?`Cadastre um compromisso por vez: escolha bairro, equipe, consultor, turno, tipo da ação e metas individuais.`:'Crie sua equipe e cadastre os consultores para começar a programar as ações.';
      $('toggleReportMode').disabled=!currentProfile.team_id;
    } else if(consultant) {
      $('fieldHelp').textContent='Escolha seu bairro de atuação, a data e descreva sua programação. O registro aparecerá no mapa para sua equipe.';
      $('toggleReportMode').textContent='Escolher bairro no mapa';
      $('managerReports').hidden=true;
    }
  }
  function updateSelectionCount() {
    $('selectedAreaCount').textContent=selectedAreaIds.size?'1 bairro selecionado':'Nenhum bairro selecionado';
    renderSelectedAreaInputs();
    if(geoLayer)geoLayer.setStyle(layerStyle);
    renderAreas();
  }
  function draftForArea(id) {
    if(reportDrafts.has(id))return reportDrafts.get(id);
    const team=state.teams.find(item=>item.supervisor_id===currentUser?.id);
    return {team_id:team?.id||'',consultant_name:'',observation:'',contracts_target:0,quotes_target:0,action_plan:'',action_shift:'',action_type:''};
  }
  function renderSelectedAreaInputs() {
    const wrapper=$('selectedAreaInputs');
    if(!wrapper)return;
    if(currentProfile?.role!=='supervisor'){wrapper.innerHTML='';return;}
    wrapper.innerHTML=[...selectedAreaIds].map(id=>{
      const feature=features.find(item=>featureId(item)===id),name=featurePlaceName(feature||{}),draft=draftForArea(id);
      const teams=state.teams.filter(team=>team.supervisor_id===currentUser?.id),selectedTeam=teams.find(team=>team.id===draft.team_id)||teams[0],roster=selectedTeam?.reps||[];
      const teamOptions=teams.map(team=>`<option value="${esc(team.id)}" ${selectedTeam?.id===team.id?'selected':''}>${esc(team.name)}</option>`).join('');
      const consultantOptions=roster.map(person=>`<option value="${esc(person)}" ${draft.consultant_name===person?'selected':''}>${esc(person)}</option>`).join('');
      const shiftOptions=ACTION_SHIFTS.map(option=>`<option value="${esc(option)}" ${draft.action_shift===option?'selected':''}>${esc(option)}</option>`).join('');
      const typeOptions=ACTION_TYPES.map(option=>`<option value="${esc(option)}" ${draft.action_type===option?'selected':''}>${esc(option)}</option>`).join('');
      return `<section class="area-report-draft"><strong>${esc(name)}</strong><p class="dialog-copy individual-hint">Este formulário registra o compromisso de um consultor. Para outra pessoa, salve e cadastre o próximo.</p><label class="field-label" for="team-${esc(id)}">Equipe</label><select class="text-field" id="team-${esc(id)}" ${teams.length<=1?'disabled':''}>${teamOptions||'<option value="">Nenhuma equipe</option>'}</select><label class="field-label" for="consultant-${esc(id)}">Consultor</label><select class="text-field" id="consultant-${esc(id)}" ${roster.length?'':'disabled'}><option value="">Selecione um consultor</option>${consultantOptions}</select>${!roster.length?'<p class="roster-empty">Cadastre consultores na equipe selecionada antes de lançar o compromisso.</p>':''}<div class="commitment-grid"><label class="field-label" for="shift-${esc(id)}">Turno</label><select class="text-field" id="shift-${esc(id)}" required><option value="">Selecione o turno</option>${shiftOptions}</select><label class="field-label" for="type-${esc(id)}">Tipo da ação</label><select class="text-field" id="type-${esc(id)}" required><option value="">Selecione o tipo</option>${typeOptions}</select><label class="field-label" for="contracts-${esc(id)}">Contratos previstos</label><input class="text-field" id="contracts-${esc(id)}" type="number" min="0" step="1" value="${esc(draft.contracts_target)}"><label class="field-label" for="quotes-${esc(id)}">Cotações previstas</label><input class="text-field" id="quotes-${esc(id)}" type="number" min="0" step="1" value="${esc(draft.quotes_target)}"></div><label class="field-label" for="action-plan-${esc(id)}">Ação que será executada no dia</label><textarea class="text-field textarea" id="action-plan-${esc(id)}" rows="3" maxlength="1500" placeholder="Ex.: prospecção em empresas, visitas agendadas, retorno de cotações...">${esc(draft.action_plan)}</textarea><label class="field-label" for="observation-${esc(id)}">Observação para o gerente (opcional)</label><textarea class="text-field textarea" id="observation-${esc(id)}" rows="2" maxlength="1500" placeholder="Informações adicionais do compromisso">${esc(draft.observation)}</textarea></section>`;
    }).join('');
    selectedAreaIds.forEach(id=>{
      const teamSelect=$(`team-${id}`),consultantSelect=$(`consultant-${id}`),shiftSelect=$(`shift-${id}`),typeSelect=$(`type-${id}`),observation=$(`observation-${id}`),contracts=$(`contracts-${id}`),quotes=$(`quotes-${id}`),actionPlan=$(`action-plan-${id}`);
      const update=()=>reportDrafts.set(id,{team_id:teamSelect?.value||'',consultant_name:consultantSelect?.value||'',action_shift:shiftSelect?.value||'',action_type:typeSelect?.value||'',observation:observation?.value||'',contracts_target:contracts?.value??0,quotes_target:quotes?.value??0,action_plan:actionPlan?.value||''});
      teamSelect?.addEventListener('change',()=>{update();const draft=reportDrafts.get(id);draft.consultant_name='';renderSelectedAreaInputs();});
      consultantSelect?.addEventListener('change',()=>{
        update();const saved=actionReports.find(report=>report.action_date===$('actionDate').value&&report.area_id===id&&report.team_id===teamSelect?.value&&report.consultant_name===consultantSelect.value);
        if(saved){contracts.value=saved.contracts_target??0;quotes.value=saved.quotes_target??0;actionPlan.value=saved.action_plan||'';observation.value=saved.observation||'';shiftSelect.value=saved.action_shift||'';typeSelect.value=saved.action_type||'';update();}
      });
      [shiftSelect,typeSelect].forEach(input=>input?.addEventListener('change',update));
      [observation,contracts,quotes,actionPlan].forEach(input=>input?.addEventListener('input',update));
    });
  }
  function toggleSelectedArea(feature) {
    const id=featureId(feature);
    if(selectedAreaIds.has(id))selectedAreaIds.delete(id);else{selectedAreaIds.clear();reportDrafts.clear();selectedAreaIds.add(id);}
    $('reportEditor').hidden=false;
    updateSelectionCount();
  }
  async function submitActionReport() {
    if(selectedAreaIds.size!==1){toast('Selecione um bairro para cadastrar um compromisso individual.');return;}
    const date=$('actionDate').value;
    if(!date){$('actionDate').focus();toast('Informe a data da ação.');return;}
    const id=[...selectedAreaIds][0],draft=draftForArea(id),team=state.teams.find(item=>item.id===draft.team_id&&item.supervisor_id===currentUser.id),consultant=(draft.consultant_name||'').trim(),roster=team?.reps||[];
    if(!team){toast('Selecione uma equipe sua para este compromisso.');return;}
    if(!consultant||!roster.includes(consultant)){$(`consultant-${id}`)?.focus();toast('Selecione um consultor cadastrado nesta equipe.');return;}
    const actionShift=$(`shift-${id}`)?.value||'',actionType=$(`type-${id}`)?.value||'';
    if(!ACTION_SHIFTS.includes(actionShift)){$(`shift-${id}`)?.focus();toast('Selecione o turno da ação.');return;}
    if(!ACTION_TYPES.includes(actionType)){$(`type-${id}`)?.focus();toast('Selecione o tipo da ação.');return;}
    const actionPlan=($(`action-plan-${id}`)?.value||'').trim();
    if(!actionPlan){$(`action-plan-${id}`)?.focus();toast('Descreva a ação que será executada pelo consultor.');return;}
    const contracts=$(`contracts-${id}`)?.value,quotes=$(`quotes-${id}`)?.value;
    if(contracts===''||quotes===''||!Number.isInteger(Number(contracts))||Number(contracts)<0||!Number.isInteger(Number(quotes))||Number(quotes)<0){toast('Informe compromissos inteiros iguais ou maiores que zero.');return;}
    const feature=features.find(item=>featureId(item)===id),row={supervisor_id:currentUser.id,team_id:team.id,consultant_name:consultant,area_id:id,area_name:featurePlaceName(feature||{}),action_date:date,consultants:[consultant],action_shift:actionShift,action_type:actionType,contracts_target:Number(contracts),quotes_target:Number(quotes),action_plan:actionPlan,observation:($(`observation-${id}`)?.value||'').trim()};
    const {error}=await supabaseClient.from('action_reports').upsert(row,{onConflict:'supervisor_id,team_id,consultant_name,area_id,action_date'});
    if(error){console.error(error);toast(`Não foi possível salvar o compromisso: ${error.message}`);return;}
    selectedAreaIds.clear();reportDrafts.delete(id);$('reportEditor').hidden=true;
    updateSelectionCount();await refreshReports();toast(`Compromisso de ${consultant} registrado em ${featurePlaceName(feature||{})}.`);
  }
  async function uploadProfilePhoto(event) {
    const file=event.target.files?.[0]; if(!file)return;
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>5*1024*1024){toast('Escolha uma foto JPG, PNG ou WebP de até 5 MB.');event.target.value='';return;}
    const extension=file.type==='image/png'?'png':file.type==='image/webp'?'webp':'jpg',path=`${currentUser.id}/avatar-${Date.now()}.${extension}`;
    const {error:uploadError}=await supabaseClient.storage.from('profile-photos').upload(path,file,{upsert:true,contentType:file.type});
    if(uploadError){toast(`Não foi possível enviar a foto: ${uploadError.message}`);return;}
    const {error}=await supabaseClient.from('profiles').update({avatar_path:path,updated_at:new Date().toISOString()}).eq('user_id',currentUser.id);
    if(error){toast('Foto enviada, mas não foi possível atualizar o perfil.');return;}
    currentProfile={...currentProfile,avatar_path:path}; profileCache.delete(path); await renderAccount();
    if(currentProfile.role==='admin')refreshReports();
    toast('Foto de perfil atualizada.');
  }
  async function handleLogin(event) {
    event.preventDefault(); $('loginError').textContent=''; $('loginSubmit').disabled=true;
    if(signupMode){
      const fullName=$('signupFullName').value.trim(),teamName=$('signupTeamName').value.trim(),email=$('loginEmail').value.trim(),password=$('loginPassword').value;
      if(!fullName||!teamName){$('loginError').textContent='Informe seu nome e o nome da equipe.';$('loginSubmit').disabled=false;return;}
      const {data,error}=await supabaseClient.auth.signUp({email,password,options:{data:{full_name:fullName,team_name:teamName,signup_source:'self-service'},emailRedirectTo:window.location.origin+window.location.pathname}});
      $('loginSubmit').disabled=false;
      if(error){$('loginError').textContent=error.message;return;}
      if(data.session){accessNotice='';await applySession(data.session);return;}
      $('loginError').textContent='Cadastro concluído. Entre com seu e-mail e senha; sua equipe será criada automaticamente.';$('loginError').classList.add('is-success');return;
    }
    const {error}=await supabaseClient.auth.signInWithPassword({email:$('loginEmail').value.trim(),password:$('loginPassword').value});
    $('loginSubmit').disabled=false;
    if(error)$('loginError').textContent=error.message==='Invalid login credentials'?'E-mail ou senha incorretos.':error.message; else accessNotice='';
  }
  let signupMode=false;
  function setAuthMode(signup){
    signupMode=signup;$('signupFields').hidden=!signup;$('authHeading').textContent=signup?'Criar acesso de supervisor':'Entrar no painel';
    $('loginSubmit').textContent=signup?'Criar conta e equipe':'Entrar';$('authModeToggle').textContent=signup?'Já tenho acesso':'Criar acesso de supervisor';
    $('loginMessage').textContent=signup?'Cadastre seu acesso de supervisor e crie sua equipe. Consultores são cadastrados por nome, sem login.':'Entre com seu e-mail e senha.';
    $('signupFullName').required=signup;$('signupTeamName').required=signup;$('loginEmail').autocomplete=signup?'email':'username';$('loginPassword').autocomplete=signup?'new-password':'current-password';$('loginPassword').minLength=signup?8:0;$('loginError').textContent='';$('loginError').classList.remove('is-success');
  }
  async function handlePasswordUpdate(event) {
    event.preventDefault();
    const password=$('newPassword').value;
    if(password.length<8){toast('Use uma senha com pelo menos 8 caracteres.');return;}
    const {error}=await supabaseClient.auth.updateUser({password});
    if(error){toast(`Não foi possível atualizar a senha: ${error.message}`);return;}
    $('passwordDialog').close();$('passwordForm').reset();toast('Senha atualizada.');
  }
  async function applySession(session) {
    if(!session){currentUser=null;currentProfile=null;state={teams:[],assignments:{}};actionReports=[];selectedAreaIds.clear();reportDrafts.clear();if(reportsChannel)supabaseClient.removeChannel(reportsChannel);reportMarkers?.clearLayers();if(geoLayer)geoLayer.setStyle(layerStyle);$('authArea').innerHTML='';$('managerReports').hidden=true;$('fieldActions').hidden=true;renderTeams();renderAreas();renderStats();showAuth();return;}
    currentUser=session.user;
    const {data,error}=await supabaseClient.from('profiles').select('*').eq('user_id',currentUser.id).maybeSingle();
    if(error||!data||!['admin','supervisor'].includes(data.role)){accessNotice='Acesso restrito ao gerente e aos supervisores.';await supabaseClient.auth.signOut();showAuth();return;}
    accessNotice='';currentProfile=data;
    try{await loadTeamsFromBackend();const assignmentsResult=await loadAssignmentsFromBackend();if(assignmentsResult.error)throw assignmentsResult.error;}catch(teamError){console.error(teamError);toast('Não foi possível carregar equipes e divisões compartilhadas.');}
    await renderAccount();
    renderTeams();
    if(!$('loginDialog').open){} else $('loginDialog').close();
    const profiles=currentProfile.role==='admin'?await loadProfiles():[];
    renderRolePanels(profiles); await refreshReports();
    $('actionDate').value=localDateValue();
    if(reportsChannel)supabaseClient.removeChannel(reportsChannel);
    reportsChannel=supabaseClient.channel('confiauto-action-reports').on('postgres_changes',{event:'*',schema:'public',table:'action_reports'},()=>refreshReports()).on('postgres_changes',{event:'*',schema:'public',table:'area_team_assignments'},async()=>{try{await loadAssignmentsFromBackend();repaint();}catch(error){console.error(error);}}).subscribe();
  }
  function initAuth() {
    wire();
    if(!backendConfigured()){
      showAuth('A conexão compartilhada ainda precisa ser configurada com o Project URL e a chave anon/public do Supabase.');
      $('loginSubmit').disabled=true;
      return;
    }
    const cfg=window.CONFIAUTO_SUPABASE_CONFIG;
    supabaseClient=window.supabase.createClient(cfg.url,cfg.anonKey);
    $('loginForm').addEventListener('submit',handleLogin);
    $('authModeToggle').addEventListener('click',()=>setAuthMode(!signupMode));
    $('passwordForm').addEventListener('submit',handlePasswordUpdate);
    $('cancelPassword').addEventListener('click',()=>$('passwordDialog').close());
    $('forgotPasswordBtn').addEventListener('click',async()=>{
      const email=$('loginEmail').value.trim();
      if(!email){$('loginError').textContent='Informe seu e-mail para receber o link de redefinição.';return;}
      const {error}=await supabaseClient.auth.resetPasswordForEmail(email,{redirectTo:window.location.origin+window.location.pathname});
      $('loginError').textContent=error?`Não foi possível enviar o link: ${error.message}`:'Se o e-mail estiver cadastrado, você receberá um link para redefinir a senha.';
    });
    $('saveActionReport').addEventListener('click',submitActionReport);
    $('exportDailyReport').addEventListener('click',exportDailyReport);
    $('actionDate').addEventListener('change',()=>{reportDrafts.clear();renderSelectedAreaInputs();});
    $('toggleReportMode').addEventListener('click',()=>{$('reportEditor').hidden=false;$('searchInput').focus();toast('Toque em um bairro no mapa para cadastrar um compromisso individual.');});
    $('clearSelection').addEventListener('click',()=>{selectedAreaIds.clear();reportDrafts.clear();updateSelectionCount();});
    $('reportDateFilter').addEventListener('change',refreshReports);
    $('clearReportFilter').addEventListener('click',()=>{$('reportDateFilter').value='';refreshReports();});
    supabaseClient.auth.onAuthStateChange((event,session)=>{if(event!=='INITIAL_SESSION')queueMicrotask(()=>applySession(session));});
    supabaseClient.auth.getSession().then(({data})=>applySession(data.session));
  }
  function wire() {
    $('addTeamBtn').addEventListener('click',()=>openTeamDialog());
    $('saveAssignBtn').addEventListener('click',()=>saveAreaAssignments());
    $('addConsultantBtn').addEventListener('click',()=>appendConsultantRow());
    $('consultantForm').addEventListener('submit',saveConsultants);
    $('teamForm').addEventListener('submit',async e=>{
      e.preventDefault();const name=$('teamNameInput').value.trim();if(!name){$('teamNameInput').focus();return;}
      const id=$('teamIdInput').value, reps=[...new Set($('teamRepInput').value.split(/[\n,;]/).map(x=>x.trim()).filter(Boolean))],existing=state.teams.find(t=>t.id===id);
      if(existing){
        const {error}=await supabaseClient.from('teams').update({name,color:selectedColor,consultants:reps}).eq('id',id).eq('supervisor_id',currentUser.id);
        if(error){toast(`Não foi possível salvar a equipe: ${error.message}`);return;}
      }else{
        const {error}=await supabaseClient.rpc('create_supervisor_team',{p_name:name,p_color:selectedColor,p_consultants:reps});
        if(error){toast(`Não foi possível criar a equipe: ${error.message}`);return;}
      }
      const {data:profile}=await supabaseClient.from('profiles').select('*').eq('user_id',currentUser.id).maybeSingle();if(profile)currentProfile=profile;
      await loadTeamsFromBackend();await renderAccount();$('teamDialog').close();renderTeams();renderRolePanels([]);toast(existing?'Equipe atualizada.':'Equipe criada.');
    });
    $('exportBtn').addEventListener('click',exportCsv); $('printBtn').addEventListener('click',()=>window.print());
    $('monthlyReportMonth').value=localDateValue().slice(0,7); $('exportMonthlyReport').addEventListener('click',exportMonthlyReport);
    $('recenterBtn').addEventListener('click',()=>geoLayer?map.fitBounds(geoLayer.getBounds(),{padding:[28,28],maxZoom:12}):map.setView(CENTER,10.5));
    $('fullscreenBtn').addEventListener('click',()=>{const el=$('.map-panel');if(!document.fullscreenElement)el.requestFullscreen?.();else document.exitFullscreen?.();setTimeout(()=>map.invalidateSize(),250);});
    $('searchInput').addEventListener('input',e=>{search=e.target.value.trim();renderAreas();if(geoLayer)geoLayer.setStyle(layerStyle);});
    document.querySelectorAll('[data-filter]').forEach(b=>b.addEventListener('click',()=>{filter=b.dataset.filter;document.querySelectorAll('[data-filter]').forEach(x=>x.classList.toggle('active',x===b));renderAreas();if(geoLayer)geoLayer.setStyle(layerStyle);}));
    document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();$('searchInput').focus();}});
  }
  initMap(); renderTeams(); renderStats(); loadNeighborhoods(); initAuth();
})();
