const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const SERVER_URL=(params.get("server")||window.GAME_CONFIG?.SERVER_URL||"").replace(/\/$/,"");
const API=(path)=>`${SERVER_URL}${path}`;
const WS_BASE=SERVER_URL || location.origin;
let role=null,roomCode=null,clientId=null,ws=null,state=null,hostToken=null;
const stored=(k)=>localStorage.getItem(k);
function send(action,data={}){if(ws?.readyState===WebSocket.OPEN)ws.send(JSON.stringify({action,data}));}
function connect(){
 const wsOrigin=WS_BASE.replace(/^http:/,"ws:").replace(/^https:/,"wss:");
 ws=new WebSocket(`${wsOrigin}/ws/${roomCode}/${clientId}`);
 ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.type==="state"){state=m.state;render();}};
 ws.onclose=()=>notify("Связь прервана. Если вернуться в комнату, соединение восстановится.");
}
function notify(text){let el=$("toast");el.textContent=text;el.className="toast";clearTimeout(notify.timer);notify.timer=setTimeout(()=>el.className="",3500);}
function showScreen(id){["home","lobby","game"].forEach(x=>$(x).classList.add("hidden"));$(id).classList.remove("hidden");}
function htmlSafe(s){return String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}
$("host-create").onclick=async()=>{
 if(!SERVER_URL){notify("Не задан адрес сервера. Откройте сайт со ссылкой ?server=https://ВАШ-ТУННЕЛ");return;}
 try{let r=await fetch(API("/api/create"),{method:"POST"});let d=await r.json();if(!r.ok)throw Error(d.detail||"Ошибка сервера");roomCode=d.code;clientId=d.host_token;hostToken=d.host_token;role="host";
  $("room-label").textContent=`КОМНАТА ${roomCode}`;$("room-code-big").textContent=roomCode;$("qr-container").innerHTML=`<img alt="QR-код входа" src="${d.qr}">`;$("join-link").textContent=d.join_url;$("copy-link").onclick=()=>navigator.clipboard.writeText(d.join_url).then(()=>notify("Ссылка скопирована")).catch(()=>notify("Не удалось скопировать ссылку"));
  showScreen("lobby");connect();
 }catch(e){notify("Не удалось создать комнату: "+e.message);}
};
$("join-btn").onclick=async()=>{
 if(!SERVER_URL){notify("Нет адреса сервера. Откройте ссылку-приглашение с QR-кода.");return;}
 const code=$("room-code").value.trim(),name=$("nickname").value.trim();
 if(!/^\d{4}$/.test(code)||!name){notify("Введите 4-значный код и ник");return;}
 try{let r=await fetch(API("/api/join"),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code,name})});let d=await r.json();if(!r.ok){notify(d.detail||"Ошибка входа");return;}roomCode=d.code;clientId=d.player_id;role="player";$("room-label").textContent=`КОМНАТА ${roomCode}`;showScreen("lobby");connect();}
 catch(e){notify("Сервер недоступен");}
};
$("start-btn").onclick=()=>send("start_game");
$("buzz-btn").onclick=()=>{send("buzz");buzzSound();};
$("correct-btn").onclick=()=>send("judge",{result:"correct"});
$("wrong-btn").onclick=()=>send("judge",{result:"wrong"});
$("skip-btn").onclick=()=>send("finish_question");
$("bid-btn").onclick=()=>{let v=Number($("bid-amount").value);if(!Number.isInteger(v)||v<=0){notify("Введите ставку");return;}send("auction_bid",{amount:v});};
$("auction-finish-btn").onclick=()=>send("auction_finish");
function buzzSound(){try{const ctx=new AudioContext(),osc=ctx.createOscillator(),gain=ctx.createGain();osc.type="square";osc.frequency.value=740;gain.gain.value=.12;osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+.14);}catch(e){}}
function nameOf(id){return state?.players.find(p=>p.id===id)?.name||"—";}
function render(){
 if(!state)return;
 showScreen(state.status==="lobby"?"lobby":"game");
 $("players-list").innerHTML=state.players.map(p=>`<div class="player-row"><span>${htmlSafe(p.name)}</span><span>${p.connected?"<span class='online'>● online</span>":"○ offline"}</span><strong>${p.score}</strong></div>`).join("");
 $("start-btn").classList.toggle("hidden",!state.is_host||state.status!=="lobby"||state.players.length===0);
 $("scoreboard").innerHTML=[...state.players].sort((a,b)=>b.score-a.score).map(p=>`<div class="score-card ${p.id===state.current_player_id?"active":""}"><div class="name">${htmlSafe(p.name)}</div><div class="score">${p.score}</div></div>`).join("");
 $("turn-label").textContent=state.current_player_id?`Ход: ${nameOf(state.current_player_id)}`:"Ожидаем ход";
 $("turn-name").textContent=state.current_player_id?nameOf(state.current_player_id):"—";
 $("turn-help").textContent=state.is_host?"Игрок выбирает клетку. Ведущий следит за вопросом.":"Клетку выбирает игрок, которому передан ход.";
 renderBoard();renderQuestion();renderCat();renderAuction();
}
function renderBoard(){
 let board=state.board||[];
 let out=`<div class="board-row"><div class="category-cell">ТЕМЫ</div>${[100,200,300,400,500].map(v=>`<div class="category-cell">${v}</div>`).join("")}</div>`;
 const canSelect=!state.is_host&&state.viewer_id===state.current_player_id&&state.status==="playing";
 board.forEach(row=>{out+=`<div class="board-row"><div class="category-cell">${htmlSafe(row.category)}</div>`;
 row.cells.forEach(c=>{let label=c.used?"·":c.kind==="cat"?"🐈":c.kind==="auction"?"⚖":c.value;
 out+=`<button class="question-cell ${c.kind!=="normal"?"special":""}" ${(!canSelect||c.used)?"disabled":""} onclick="selectCell('${c.question_id}')">${label}</button>`;});out+="</div>";});
 $("board").innerHTML=out;
}
function selectCell(id){send("select_cell",{question_id:id});}
function renderQuestion(){
 const q=state.question,shown=q&&["question","cat_answer","cat_transfer","auction"].includes(state.status);
 $("question-view").classList.toggle("hidden",!shown);
 if(!shown)return;
 $("question-category").textContent=q.category;$("question-value").textContent=`${q.value} очков`;$("question-text").textContent=q.text;
 $("answer-view").textContent=state.is_host?`Ответ: ${q.answer||"не задан"}`:"";$("answer-view").classList.toggle("hidden",!state.is_host);
 $("buzzed-label").textContent=state.buzzed_player_id?`Отвечает: ${nameOf(state.buzzed_player_id)}`:"";
 const canBuzz=!state.is_host&&state.status==="question"&&!state.buzz_locked&&!state.attempts.includes(state.viewer_id);
 $("buzz-btn").classList.toggle("hidden",!canBuzz);
 $("judge-controls").classList.toggle("hidden",!state.is_host||!state.buzzed_player_id);
 $("skip-btn").classList.toggle("hidden",!state.is_host);
 $("timeout-label").textContent=state.last_error||(state.buzz_locked?"Баззер закрыт":`Осталось ${state.buzz_remaining} сек.`);
}
function renderCat(){
 const active=state.status==="cat_transfer";$("cat-view").classList.toggle("hidden",!active);if(!active)return;
 $("cat-targets").innerHTML=state.is_host?state.players.filter(p=>p.id!==state.current_player_id).map(p=>`<button onclick="catTransfer('${p.id}')">Передать: ${htmlSafe(p.name)}</button>`).join(""):"<p>Ведущий выбирает игрока-получателя…</p>";
}
function catTransfer(id){send("cat_transfer",{target_id:id});}
function renderAuction(){
 const active=state.status==="auction";$("auction-view").classList.toggle("hidden",!active);if(!active)return;
 $("bids-list").innerHTML=Object.entries(state.auction_bids).map(([id,v])=>`<div class="player-row"><span>${htmlSafe(nameOf(id))}</span><strong>${v}</strong></div>`).join("");
 $("auction-finish-btn").classList.toggle("hidden",!state.is_host);
}
const qrCode=params.get("room");if(qrCode){$("room-code").value=qrCode;}
if(!SERVER_URL && params.get("room"))notify("В ссылке нет адреса игрового сервера.");
