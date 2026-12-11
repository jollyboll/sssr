-- SSSR multiplayer backend for Supabase
-- Run this file once in Supabase Dashboard -> SQL Editor.
-- Browser clients receive only the publishable key. Never put a secret/service-role key here.

create table if not exists public.game_rooms (
  code text primary key check (code ~ '^[0-9]{4}$'),
  host_token text not null,
  state jsonb not null,
  created_at timestamptz not null default now()
);

alter table public.game_rooms enable row level security;
revoke all on public.game_rooms from anon, authenticated;

create or replace function public.sssr_public_state(p_state jsonb, p_host_token text, p_token text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_host boolean := p_token = p_host_token;
  v_result jsonb := p_state;
  v_board jsonb;
  v_row jsonb;
  v_cells jsonb;
  v_cell jsonb;
begin
  v_board := '[]'::jsonb;
  for v_row in select value from jsonb_array_elements(coalesce(p_state->'board','[]'::jsonb))
  loop
    v_cells := '[]'::jsonb;
    for v_cell in select value from jsonb_array_elements(coalesce(v_row->'cells','[]'::jsonb))
    loop
      v_cells := v_cells || jsonb_build_array(v_cell - 'answer');
    end loop;
    v_board := v_board || jsonb_build_array(jsonb_set(v_row, '{cells}', v_cells));
  end loop;

  v_result := jsonb_set(v_result, '{board}', v_board);
  if not v_host and jsonb_typeof(v_result->'question') = 'object' then
    v_result := jsonb_set(v_result, '{question}', (v_result->'question') - 'answer');
  end if;
  return v_result || jsonb_build_object('is_host',v_host,'viewer_id',p_token);
end;
$$;

create or replace function public.sssr_notify_room(p_code text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform realtime.send(
    jsonb_build_object('changed', true),
    'state_changed',
    'room:' || p_code,
    false
  );
end;
$$;

create or replace function public.create_game()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
  v_token text := replace(gen_random_uuid()::text,'-','');
  v_template jsonb := '[
    {"category":"Наука","cells":[
      {"value":100,"kind":"normal","text":"Какая планета ближе всего к Солнцу?","answer":"Меркурий"},
      {"value":200,"kind":"normal","text":"Как называется центр атома?","answer":"Ядро"},
      {"value":300,"kind":"normal","text":"Какой газ растения поглощают при фотосинтезе?","answer":"Углекислый газ"},
      {"value":400,"kind":"normal","text":"Сколько костей обычно у взрослого человека?","answer":"206"},
      {"value":500,"kind":"normal","text":"Как называется переход вещества из газа в жидкость?","answer":"Конденсация"}]},
    {"category":"География","cells":[
      {"value":100,"kind":"normal","text":"Столица Франции?","answer":"Париж"},
      {"value":200,"kind":"normal","text":"Какой океан самый большой?","answer":"Тихий океан"},
      {"value":300,"kind":"normal","text":"На каком материке находится Египет?","answer":"Африка"},
      {"value":400,"kind":"normal","text":"Как называется самая высокая гора мира?","answer":"Эверест"},
      {"value":500,"kind":"normal","text":"Какая страна имеет форму длинной узкой полосы вдоль Анд?","answer":"Чили"}]},
    {"category":"Кино","cells":[
      {"value":100,"kind":"normal","text":"Как зовут волшебника из книг о Гарри Поттере с фамилией Поттер?","answer":"Гарри"},
      {"value":200,"kind":"normal","text":"Как называется игрушечный космический рейнджер из «Истории игрушек»?","answer":"Базз Лайтер"},
      {"value":300,"kind":"normal","text":"В какой франшизе есть персонаж Дарт Вейдер?","answer":"Звёздные войны"},
      {"value":400,"kind":"normal","text":"Как зовут львёнка — главного героя «Короля Льва»?","answer":"Симба"},
      {"value":500,"kind":"normal","text":"Кто снял фильм «Титаник» 1997 года?","answer":"Джеймс Кэмерон"}]},
    {"category":"История","cells":[
      {"value":100,"kind":"normal","text":"В каком году закончилась Вторая мировая война?","answer":"1945"},
      {"value":200,"kind":"normal","text":"Как назывался корабль Колумба, на котором он пересёк Атлантику в 1492 году?","answer":"Санта-Мария (один из кораблей экспедиции)"},
      {"value":300,"kind":"normal","text":"В какой стране появились Олимпийские игры?","answer":"В Древней Греции"},
      {"value":400,"kind":"normal","text":"Как назывался период возрождения искусства и науки в Европе?","answer":"Ренессанс"},
      {"value":500,"kind":"normal","text":"Какой город был столицей Византийской империи?","answer":"Константинополь"}]},
    {"category":"Разное","cells":[
      {"value":100,"kind":"normal","text":"Сколько сторон у шестиугольника?","answer":"Шесть"},
      {"value":200,"kind":"normal","text":"Как называется прибор для измерения температуры?","answer":"Термометр"},
      {"value":300,"kind":"normal","text":"Сколько минут в двух часах?","answer":"120"},
      {"value":400,"kind":"normal","text":"Как называется число, которое делится только на 1 и само себя?","answer":"Простое число"},
      {"value":500,"kind":"normal","text":"Как называется многоугольник с восемью сторонами?","answer":"Восьмиугольник"}]}
  ]'::jsonb;
  v_board jsonb := '[]'::jsonb;
  v_row jsonb;
  v_cells jsonb;
  v_cell jsonb;
  v_state jsonb;
  v_try integer;
begin
  for v_try in 1..100 loop
    v_code := lpad(floor(random()*10000)::integer::text,4,'0');
    exit when not exists(select 1 from public.game_rooms where code=v_code);
  end loop;
  if exists(select 1 from public.game_rooms where code=v_code) then
    raise exception 'Не удалось создать комнату. Попробуйте ещё раз.';
  end if;

  for v_row in select value from jsonb_array_elements(v_template)
  loop
    v_cells := '[]'::jsonb;
    for v_cell in select value from jsonb_array_elements(v_row->'cells')
    loop
      v_cells := v_cells || jsonb_build_array(v_cell || jsonb_build_object('question_id',replace(gen_random_uuid()::text,'-',''),'used',false));
    end loop;
    v_board := v_board || jsonb_build_array(jsonb_build_object('category',v_row->>'category','cells',v_cells));
  end loop;

  v_state := jsonb_build_object(
    'status','lobby','players','[]'::jsonb,'board',v_board,
    'current_player_id',null,'question',null,'buzzed_player_id',null,
    'buzz_locked',false,'buzz_remaining',20,'attempts','[]'::jsonb,
    'last_error','','auction_bids','{}'::jsonb
  );
  insert into public.game_rooms(code,host_token,state) values(v_code,v_token,v_state);
  return jsonb_build_object('code',v_code,'host_token',v_token,'state',public.sssr_public_state(v_state,v_token,v_token));
end;
$$;

create or replace function public.join_game(p_code text, p_name text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room public.game_rooms%rowtype;
  v_token text := replace(gen_random_uuid()::text,'-','');
  v_players jsonb;
begin
  select * into v_room from public.game_rooms where code=p_code for update;
  if not found then raise exception 'Комната не найдена'; end if;
  if v_room.state->>'status' <> 'lobby' then raise exception 'Игра уже началась'; end if;
  if jsonb_array_length(v_room.state->'players') >= 8 then raise exception 'Комната заполнена'; end if;
  if length(trim(coalesce(p_name,'')))=0 then raise exception 'Введите ник'; end if;
  v_players := coalesce(v_room.state->'players','[]'::jsonb) ||
    jsonb_build_array(jsonb_build_object('id',v_token,'name',left(trim(p_name),20),'score',0,'connected',true));
  update public.game_rooms set state=jsonb_set(
    jsonb_set(v_room.state,'{players}',v_players),
    '{current_player_id}',case when v_room.state->>'current_player_id' is null then to_jsonb(v_token) else v_room.state->'current_player_id' end
  ) where code=p_code;
  perform public.sssr_notify_room(p_code);
  return jsonb_build_object('code',p_code,'player_id',v_token);
end;
$$;

create or replace function public.get_game_state(p_code text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare v_room public.game_rooms%rowtype;
begin
  select * into v_room from public.game_rooms where code=p_code;
  if not found then raise exception 'Комната не найдена'; end if;
  if p_token <> v_room.host_token and not exists(
    select 1 from jsonb_array_elements(v_room.state->'players') p where p->>'id'=p_token
  ) then raise exception 'Нет доступа к комнате'; end if;
  return public.sssr_public_state(v_room.state,v_room.host_token,p_token);
end;
$$;

create or replace function public.set_game_presence(p_code text, p_token text, p_connected boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_room public.game_rooms%rowtype; v_players jsonb; v_player jsonb;
begin
  select * into v_room from public.game_rooms where code=p_code for update;
  if not found or p_token=v_room.host_token then return; end if;
  v_players := '[]'::jsonb;
  for v_player in select value from jsonb_array_elements(v_room.state->'players')
  loop
    if v_player->>'id'=p_token then
      v_player := jsonb_set(v_player,'{connected}',to_jsonb(p_connected));
    end if;
    v_players := v_players || jsonb_build_array(v_player);
  end loop;
  update public.game_rooms set state=jsonb_set(v_room.state,'{players}',v_players) where code=p_code;
  perform public.sssr_notify_room(p_code);
end;
$$;

create or replace function public.game_action(p_code text, p_token text, p_action text, p_data jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_room public.game_rooms%rowtype;
  v_state jsonb;
  v_players jsonb;
  v_player jsonb;
  v_board jsonb;
  v_row jsonb;
  v_cells jsonb;
  v_cell jsonb;
  v_question jsonb;
  v_is_host boolean;
  v_buzzer text;
  v_result text;
  v_amount integer;
  v_ids text[];
  v_idx integer;
  v_current text;
  v_attempts jsonb;
begin
  select * into v_room from public.game_rooms where code=p_code for update;
  if not found then raise exception 'Комната не найдена'; end if;
  v_is_host := p_token=v_room.host_token;
  if not v_is_host and not exists(select 1 from jsonb_array_elements(v_room.state->'players') p where p->>'id'=p_token) then
    raise exception 'Нет доступа к комнате';
  end if;
  v_state := v_room.state;
  v_players := v_state->'players';

  if p_action='end_game' and v_is_host and v_state->>'status' <> 'finished' then
    v_state := jsonb_set(v_state,'{status}','"finished"'::jsonb);
    v_state := jsonb_set(v_state,'{question}','null'::jsonb);
    v_state := jsonb_set(v_state,'{buzzed_player_id}','null'::jsonb);
    v_state := jsonb_set(v_state,'{buzz_locked}','false'::jsonb);
    v_state := jsonb_set(v_state,'{attempts}','[]'::jsonb);
    v_state := jsonb_set(v_state,'{auction_bids}','{}'::jsonb);

  elsif p_action='leave_game' and not v_is_host then
    select coalesce(jsonb_agg(value),'[]'::jsonb) into v_players
    from jsonb_array_elements(v_players)
    where value->>'id' <> p_token;
    v_state := jsonb_set(v_state,'{players}',v_players);
    if v_state->>'current_player_id'=p_token then
      v_state := jsonb_set(v_state,'{current_player_id}',
        coalesce((select value->'id' from jsonb_array_elements(v_players) limit 1),'null'::jsonb));
    end if;
    if v_state->>'buzzed_player_id'=p_token then
      v_state := jsonb_set(v_state,'{buzzed_player_id}','null'::jsonb);
      v_state := jsonb_set(v_state,'{buzz_locked}','false'::jsonb);
    end if;
    select coalesce(jsonb_agg(value),'[]'::jsonb) into v_attempts
    from jsonb_array_elements(coalesce(v_state->'attempts','[]'::jsonb))
    where value #>> '{}' <> p_token;
    v_state := jsonb_set(v_state,'{attempts}',v_attempts);

  elsif p_action='start_game' and v_is_host and v_state->>'status'='lobby' and jsonb_array_length(v_players)>0 then
    v_state := jsonb_set(v_state,'{status}','"playing"'::jsonb);
    v_state := jsonb_set(v_state,'{current_player_id}',v_players->0->'id');

  elsif p_action='select_cell' and not v_is_host and v_state->>'status'='playing' then
    if p_token <> v_state->>'current_player_id' then return public.sssr_public_state(v_state,v_room.host_token,p_token); end if;
    v_board := '[]'::jsonb; v_question := null;
    for v_row in select value from jsonb_array_elements(v_state->'board')
    loop
      v_cells := '[]'::jsonb;
      for v_cell in select value from jsonb_array_elements(v_row->'cells')
      loop
        if v_cell->>'question_id'=p_data->>'question_id' and coalesce((v_cell->>'used')::boolean,false)=false then
          v_question := v_cell || jsonb_build_object('category',v_row->>'category');
          v_cell := jsonb_set(v_cell,'{used}','true'::jsonb);
        end if;
        v_cells := v_cells || jsonb_build_array(v_cell);
      end loop;
      v_board := v_board || jsonb_build_array(jsonb_set(v_row,'{cells}',v_cells));
    end loop;
    if v_question is null then return public.sssr_public_state(v_state,v_room.host_token,p_token); end if;
    v_state := jsonb_set(v_state,'{board}',v_board);
    v_state := jsonb_set(v_state,'{question}',v_question);
    v_state := jsonb_set(v_state,'{status}',to_jsonb(case when v_question->>'kind'='cat' then 'cat_transfer' when v_question->>'kind'='auction' then 'auction' else 'question' end));
    v_state := jsonb_set(v_state,'{buzzed_player_id}','null'::jsonb);
    v_state := jsonb_set(v_state,'{buzz_locked}','false'::jsonb);
    v_state := jsonb_set(v_state,'{attempts}','[]'::jsonb);
    v_state := jsonb_set(v_state,'{last_error}','""'::jsonb);
    v_state := jsonb_set(v_state,'{buzz_remaining}','20'::jsonb);

  elsif p_action='buzz' and not v_is_host and v_state->>'status'='question' then
    if coalesce((v_state->>'buzz_locked')::boolean,false) or (v_state->'attempts') ? p_token then
      return public.sssr_public_state(v_state,v_room.host_token,p_token);
    end if;
    v_state := jsonb_set(v_state,'{buzz_locked}','true'::jsonb);
    v_state := jsonb_set(v_state,'{buzzed_player_id}',to_jsonb(p_token));

  elsif p_action='judge' and v_is_host and v_state->>'status'='question' then
    v_buzzer := v_state->>'buzzed_player_id'; v_result := p_data->>'result';
    if v_buzzer is null then return public.sssr_public_state(v_state,v_room.host_token,p_token); end if;
    if v_result='correct' then
      v_players := '[]'::jsonb;
      for v_player in select value from jsonb_array_elements(v_state->'players')
      loop
        if v_player->>'id'=v_buzzer then
          v_player := jsonb_set(v_player,'{score}',to_jsonb(coalesce((v_player->>'score')::integer,0)+(v_state->'question'->>'value')::integer));
        end if;
        v_players := v_players || jsonb_build_array(v_player);
      end loop;
      v_state := jsonb_set(v_state,'{players}',v_players);
      v_state := jsonb_set(v_state,'{status}','"playing"'::jsonb);
      v_state := jsonb_set(v_state,'{question}','null'::jsonb);
      v_state := jsonb_set(v_state,'{buzzed_player_id}','null'::jsonb);
      v_state := jsonb_set(v_state,'{buzz_locked}','false'::jsonb);
      v_state := jsonb_set(v_state,'{attempts}','[]'::jsonb);
      select array_agg(p->>'id' order by ord) into v_ids from jsonb_array_elements(v_players) with ordinality t(p,ord);
      v_current := v_state->>'current_player_id';
      v_idx := array_position(v_ids,v_current);
      if coalesce(array_length(v_ids,1),0)>0 then
        v_state := jsonb_set(v_state,'{current_player_id}',to_jsonb(v_ids[(coalesce(v_idx,0)%array_length(v_ids,1))+1]));
      end if;
    elsif v_result='wrong' then
      v_attempts := coalesce(v_state->'attempts','[]'::jsonb) || jsonb_build_array(v_buzzer);
      v_state := jsonb_set(v_state,'{attempts}',v_attempts);
      v_state := jsonb_set(v_state,'{buzzed_player_id}','null'::jsonb);
      v_state := jsonb_set(v_state,'{buzz_locked}','false'::jsonb);
      v_state := jsonb_set(v_state,'{last_error}','"Неверно. Можно отвечать следующему игроку."'::jsonb);
      if jsonb_array_length(v_attempts)>=jsonb_array_length(v_players) then
        v_state := jsonb_set(v_state,'{status}','"playing"'::jsonb);
        v_state := jsonb_set(v_state,'{question}','null'::jsonb);
        v_state := jsonb_set(v_state,'{attempts}','[]'::jsonb);
        select array_agg(p->>'id' order by ord) into v_ids from jsonb_array_elements(v_players) with ordinality t(p,ord);
        v_current := v_state->>'current_player_id'; v_idx := array_position(v_ids,v_current);
        if coalesce(array_length(v_ids,1),0)>0 then
          v_state := jsonb_set(v_state,'{current_player_id}',to_jsonb(v_ids[(coalesce(v_idx,0)%array_length(v_ids,1))+1]));
        end if;
      end if;
    end if;

  elsif p_action='finish_question' and v_is_host then
    v_state := jsonb_set(v_state,'{status}','"playing"'::jsonb);
    v_state := jsonb_set(v_state,'{question}','null'::jsonb);
    v_state := jsonb_set(v_state,'{buzzed_player_id}','null'::jsonb);
    v_state := jsonb_set(v_state,'{buzz_locked}','false'::jsonb);
    v_state := jsonb_set(v_state,'{attempts}','[]'::jsonb);
    v_state := jsonb_set(v_state,'{last_error}','""'::jsonb);
    select array_agg(p->>'id' order by ord) into v_ids from jsonb_array_elements(v_players) with ordinality t(p,ord);
    v_current := v_state->>'current_player_id'; v_idx := array_position(v_ids,v_current);
    if coalesce(array_length(v_ids,1),0)>0 then
      v_state := jsonb_set(v_state,'{current_player_id}',to_jsonb(v_ids[(coalesce(v_idx,0)%array_length(v_ids,1))+1]));
    end if;

  elsif p_action='auction_bid' and not v_is_host and v_state->>'status'='auction' then
    select value into v_player from jsonb_array_elements(v_players) where value->>'id'=p_token;
    v_amount := case when (p_data->>'amount') ~ '^\d+$' then (p_data->>'amount')::integer else 0 end;
    if v_amount>0 and v_amount<=coalesce((v_player->>'score')::integer,0) then
      v_state := jsonb_set(v_state,'{auction_bids}',jsonb_set(coalesce(v_state->'auction_bids','{}'::jsonb),array[p_token],to_jsonb(greatest(v_amount,coalesce((v_state->'auction_bids'->>p_token)::integer,0))),true));
    end if;

  elsif p_action='auction_finish' and v_is_host and v_state->>'status'='auction' then
    v_state := jsonb_set(v_state,'{status}','"playing"'::jsonb);
    v_state := jsonb_set(v_state,'{auction_bids}','{}'::jsonb);

  elsif p_action='cat_transfer' and v_is_host and v_state->>'status'='cat_transfer' then
    if exists(select 1 from jsonb_array_elements(v_players) p where p->>'id'=p_data->>'target_id') then
      v_state := jsonb_set(v_state,'{current_player_id}',to_jsonb(p_data->>'target_id'));
      v_state := jsonb_set(v_state,'{status}','"question"'::jsonb);
    end if;
  end if;

  update public.game_rooms set state=v_state where code=p_code;
  perform public.sssr_notify_room(p_code);
  return public.sssr_public_state(v_state,v_room.host_token,p_token);
end;
$$;

revoke all on function public.sssr_public_state(jsonb,text,text) from public;
revoke all on function public.sssr_notify_room(text) from public;
revoke all on function public.create_game() from public;
revoke all on function public.join_game(text,text) from public;
revoke all on function public.get_game_state(text,text) from public;
revoke all on function public.set_game_presence(text,text,boolean) from public;
revoke all on function public.game_action(text,text,text,jsonb) from public;
grant execute on function public.create_game() to anon, authenticated;
grant execute on function public.join_game(text,text) to anon, authenticated;
grant execute on function public.get_game_state(text,text) to anon, authenticated;
grant execute on function public.set_game_presence(text,text,boolean) to anon, authenticated;
grant execute on function public.game_action(text,text,text,jsonb) to anon, authenticated;
