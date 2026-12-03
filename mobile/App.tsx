import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Image, KeyboardAvoidingView, Linking, Platform, Pressable, SafeAreaView,
  ScrollView, StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ScrollViewInstance } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';

const API = 'http://100.71.238.73:7860';
const MODEL2 = 'huihui_ai/qwen3.5-abliterated:2B-q4_K';
const MODEL4 = 'huihui_ai/qwen3.5-abliterated:4B-q4_K';
const STORE = 'radxa-chat-mobile-v1';
type Source = { title: string; url: string; snippet?: string };
type ImageResult = { title: string; url: string; source: string };
type Message = { role: 'user' | 'assistant'; content: string; sources?: Source[]; images?: ImageResult[] };
type Theme = 'black' | 'light' | 'purple' | 'blue';
type Chat = { id: string; title: string; model: string; updated: number; messages: Message[]; requestId?: string; jobId?: string; jobStatus?: string; webSearch?: boolean };

export default function App() {
  const [chats, setChats] = useState<Chat[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [model, setModel] = useState(MODEL2);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState<boolean | null>(null);
  const [drawer, setDrawer] = useState(false);
  const [modelMenu, setModelMenu] = useState(false);
  const [error, setError] = useState('');
  const [theme, setTheme] = useState<Theme>('black');
  const [searchEnabled, setSearchEnabled] = useState(true);
  const styles = s(theme);
  const scroll = useRef<ScrollViewInstance>(null);
  const watchers = useRef(new Set<string>());
  const cancelRequested = useRef(new Set<string>());
  const loaded = useRef(false);
  const current = chats.find(c => c.id === active) || null;

  useEffect(() => {
    Promise.all([AsyncStorage.getItem(STORE), AsyncStorage.getItem('cyberdeck-theme'), AsyncStorage.getItem('cyberdeck-search-enabled')]).then(([value, savedTheme, savedSearch]) => { if (value) setChats(JSON.parse(value)); if (savedTheme === 'light' || savedTheme === 'purple' || savedTheme === 'blue' || savedTheme === 'black') setTheme(savedTheme); if (savedSearch !== null) setSearchEnabled(savedSearch !== 'false'); loaded.current = true; }).catch(() => { loaded.current = true; });
    expoFetch(`${API}/api/health`).then(r => setOnline(r.ok)).catch(() => setOnline(false));
  }, []);
  useEffect(() => { if (loaded.current) AsyncStorage.setItem(STORE, JSON.stringify(chats)).catch(() => {}); }, [chats]);
  useEffect(() => { if (loaded.current) AsyncStorage.setItem('cyberdeck-theme', theme).catch(() => {}); }, [theme]);
  useEffect(() => { if (loaded.current) AsyncStorage.setItem('cyberdeck-search-enabled', String(searchEnabled)).catch(() => {}); }, [searchEnabled]);
  useEffect(() => { scroll.current?.scrollToEnd({ animated: true }); }, [current?.messages, busy]);

  const update = (id: string, messages: Message[]) => setChats(prev => prev.map(c => c.id === id ? { ...c, messages, updated: Date.now() } : c));
  const watchJob = async (initial: Chat) => {
    if (!initial.requestId || watchers.current.has(initial.id)) return;
    watchers.current.add(initial.id);
    try {
      let jobId = initial.jobId;
      if (!jobId) {
        const start = await expoFetch(`${API}/api/jobs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_id: initial.requestId, model: initial.model, messages: initial.messages.slice(0, -1), web_search: initial.webSearch !== false }) });
        const data = await start.json(); if (!start.ok) throw new Error(data.error || `HTTP ${start.status}`); jobId = data.job_id;
        setChats(prev => prev.map(c => c.id === initial.id ? { ...c, jobId, jobStatus: data.status } : c));
      }
      if (cancelRequested.current.has(initial.id)) { cancelRequested.current.delete(initial.id); await expoFetch(`${API}/api/jobs/${encodeURIComponent(jobId!)}`, { method: 'DELETE' }); }
      while (true) {
        const response = await expoFetch(`${API}/api/jobs/${encodeURIComponent(jobId!)}`); if (!response.ok) throw new Error(`Сервер ответил ${response.status}`);
        const job = await response.json();
        setChats(prev => prev.map(c => c.id === initial.id ? { ...c, jobId, jobStatus: job.status, messages: [...c.messages.slice(0, -1), { role: 'assistant', content: job.answer || '', sources: job.sources || [], images: job.images || [] }] } : c));
        if (['completed','failed','cancelled'].includes(job.status)) { if (job.error) setError(job.error); break; }
        await new Promise(resolve => setTimeout(resolve, 900));
      }
    } catch (e: any) { setError(e?.message || 'Связь с Radxa потеряна. Ответ продолжится на сервере.'); }
    finally { watchers.current.delete(initial.id); }
  };
  useEffect(() => { if (loaded.current) chats.filter(c => c.requestId && !['completed','failed','cancelled'].includes(c.jobStatus || '')).forEach(c => { void watchJob(c); }); }, [chats.length, loaded.current]);
  const newChat = () => { setActive(null); setDrawer(false); setError(''); };
  const selectModel = (m: string) => {
    setModelMenu(false);
    setModel(m);
    if (current) setChats(prev => prev.map(c => c.id === current.id ? { ...c, model: m } : c));
  };
  const chosenModel = current?.model || model;
  const send = async () => {
    const text = draft.trim(); if (!text || busy) return;
    setDraft(''); setError('');
    const id = current?.id || `${Date.now()}`;
    const base: Chat = current || { id, title: text.length > 40 ? `${text.slice(0, 40)}…` : text, model: chosenModel, updated: Date.now(), messages: [] };
    const requestId = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const next = [...base.messages, { role: 'user' as const, content: text }, { role: 'assistant' as const, content: '' }];
    const queued: Chat = { ...base, model: chosenModel, messages: next, requestId, jobId: undefined, jobStatus: 'starting', webSearch: searchEnabled };
    if (!current) { setChats(prev => [queued, ...prev]); setActive(id); } else setChats(prev => prev.map(c => c.id === id ? queued : c));
    setBusy(true); await watchJob(queued); setBusy(false);
  };
  const deleteChat = (id: string) => { setChats(prev => prev.filter(c => c.id !== id)); if (active === id) setActive(null); };
  const stop = async () => { if (!current) return; if (!current.jobId) { cancelRequested.current.add(current.id); return; } try { await expoFetch(`${API}/api/jobs/${encodeURIComponent(current.jobId)}`, { method: 'DELETE' }); } catch {} };
  const generating = !!current && ['starting','queued','running'].includes(current.jobStatus || '');
  const themeNames: Record<Theme,string> = {black:'Чёрная',light:'Светлая',purple:'Фиолетовая',blue:'Синяя'};

  return <SafeAreaView style={styles.safe}>
    <StatusBar barStyle={theme==='light' ? 'dark-content' : 'light-content'} />
    <View style={styles.top}>
      <Pressable style={styles.topButton} onPress={() => setDrawer(true)}><Text style={styles.topButtonText}>☰</Text></Pressable>
      <Text style={styles.brand}>CyberDeck AI</Text>
      <Pressable style={styles.modelButton} onPress={() => setModelMenu(v => !v)}><Text style={styles.spark}>✦</Text><Text style={styles.modelText}>{chosenModel.includes(':2B') ? 'Qwen 2B' : 'Qwen 4B'}</Text><Text style={styles.chevron}>⌄</Text></Pressable>
      <Pressable style={styles.themeButton} onPress={() => setTheme(t => (['black','light','purple','blue'] as Theme[])[(['black','light','purple','blue'].indexOf(t)+1)%4])}><Text style={styles.onlineText}>{themeNames[theme]}</Text></Pressable><View style={styles.onlineWrap}><View style={[styles.dot, online === true ? styles.dotOn : online === false ? styles.dotOff : styles.dotWait]} /><Text style={styles.onlineText}>{online === true ? 'Radxa' : online === false ? 'Офлайн' : '…'}</Text></View>
    </View>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scroll} contentContainerStyle={[styles.scroll, !current && styles.scrollWelcome]} keyboardShouldPersistTaps="handled">
        {!current || current.messages.length === 0 ? <View style={styles.welcome}>
          <View style={styles.heroIcon}><Text style={styles.heroSpark}>✦</Text></View>
          <Text style={styles.eyebrow}>CYBERDECK AI · МОДЕЛЬ НА RADXA</Text>
          <Text style={styles.heading}>Чем помочь?</Text>
          <Text style={styles.subheading}>Ответ генерируется на Radxa. Поиск в интернете включён.</Text>
          <View style={styles.suggestions}>
            <Pressable style={styles.suggestion} onPress={() => setDraft('Объясни простыми словами, как работает оперативная память.')}><Text style={styles.suggestionText}>Объяснить тему</Text><Text style={styles.arrow}>↗</Text></Pressable>
            <Pressable style={styles.suggestion} onPress={() => setDraft('Напиши Python-функцию для ')}><Text style={styles.suggestionText}>Помочь с кодом</Text><Text style={styles.arrow}>↗</Text></Pressable>
            <Pressable style={styles.suggestion} onPress={() => setDraft('Переведи на английский: ')}><Text style={styles.suggestionText}>Перевести текст</Text><Text style={styles.arrow}>↗</Text></Pressable>
          </View>
        </View> : current.messages.map((m, i) => <View key={`${current.id}-${i}`} style={styles.messageRow}>
          <View style={[styles.avatar, m.role === 'assistant' ? styles.avatarAI : styles.avatarUser]}><Text style={styles.avatarText}>{m.role === 'assistant' ? '✦' : 'Вы'}</Text></View>
          <View style={styles.messageBody}>{m.content ? <Text selectable style={styles.messageText}>{m.content}</Text> : ['starting','queued','running'].includes(current.jobStatus || '') && i === current.messages.length - 1 ? <ActivityIndicator color={styles.accent.color as string} /> : null}{!!m.images?.length && <ScrollView horizontal style={styles.images}>{m.images.map(img => <Pressable key={img.url} onPress={() => Linking.openURL(img.source || img.url)} style={styles.imageCard}><Image source={{uri:img.url}} style={styles.image}/><Text numberOfLines={2} style={styles.imageTitle}>{img.title}</Text></Pressable>)}</ScrollView>}{!!m.sources?.length && <View style={styles.sources}><Text style={styles.sourceHeading}>Источники</Text>{m.sources.map((src,n)=><Text key={src.url} onPress={() => Linking.openURL(src.url)} style={styles.sourceLink}>[{n+1}] {src.title}</Text>)}</View>}</View>
        </View>)}
        {!!error && <Text style={styles.error}>{error}</Text>}
      </ScrollView>
      <View style={styles.composerWrap}>
        <View style={styles.composer}><TextInput value={draft} onChangeText={setDraft} placeholder="Напишите сообщение…" placeholderTextColor="#777984" multiline style={styles.input} editable={!busy} returnKeyType="default" />
          <View style={styles.composerBottom}><Pressable onPress={() => setSearchEnabled(v => !v)} style={[styles.searchButton, searchEnabled && styles.searchActive]}><Text style={styles.searchText}>◎ Интернет {searchEnabled?'вкл':'выкл'}</Text></Pressable><Text style={styles.hint}>{chosenModel.includes(':2B') ? 'Быстрая модель' : 'Модель 4B'}</Text>
            {generating ? <Pressable style={styles.stop} onPress={stop}><Text style={styles.stopText}>■ Стоп</Text></Pressable> : <Pressable disabled={!draft.trim() || busy} style={[styles.send, (!draft.trim() || busy) && styles.sendDisabled]} onPress={send}><Text style={styles.sendText}>↑</Text></Pressable>}
          </View>
        </View>
        <Text style={styles.disclaimer}>Поиск передаёт запрос поисковым службам; ответ генерируется на Radxa</Text>
      </View>
    </KeyboardAvoidingView>
    {modelMenu && <View style={styles.popover}><Pressable style={styles.popItem} onPress={() => selectModel(MODEL2)}><Text style={styles.popTitle}>Qwen 2B</Text><Text style={styles.popSub}>Быстрые повседневные ответы</Text></Pressable><Pressable style={styles.popItem} onPress={() => selectModel(MODEL4)}><Text style={styles.popTitle}>Qwen 4B</Text><Text style={styles.popSub}>Сложные задачи и анализ</Text></Pressable></View>}
    {drawer && <View style={styles.overlay}><Pressable style={styles.scrim} onPress={() => setDrawer(false)} /><View style={styles.drawer}><Text style={styles.drawerBrand}>✦  CyberDeck AI</Text><Pressable style={styles.newChat} onPress={newChat}><Text style={styles.newChatText}>＋  Новый чат</Text></Pressable><Text style={styles.historyLabel}>ИСТОРИЯ</Text><ScrollView>{chats.map(c => <Pressable key={c.id} style={[styles.chatItem, c.id === active && styles.chatSelected]} onPress={() => { setActive(c.id); setDrawer(false); }}><Text numberOfLines={1} style={styles.chatTitle}>{c.title || 'Новый чат'}</Text><Text style={styles.delete} onPress={() => deleteChat(c.id)}>×</Text></Pressable>)}</ScrollView><Text style={styles.localNote}>История только на телефоне</Text></View></View>}
  </SafeAreaView>;
}

const s = (theme: Theme) => {
  const palettes: Record<Theme, any> = {
    black:{bg:'#050607',panel:'#0c0e11',panel2:'#15191e',line:'#252b32',text:'#f2f5f7',muted:'#8d98a2',accent:'#40e0bf',accent2:'#59b9fa'},
    light:{bg:'#f3f6fa',panel:'#ffffff',panel2:'#e8eef4',line:'#d6dee8',text:'#1d2732',muted:'#687684',accent:'#197a68',accent2:'#287bb5'},
    purple:{bg:'#0b0812',panel:'#130f1d',panel2:'#1d1729',line:'#352941',text:'#f0e9ff',muted:'#a89bb8',accent:'#c59aff',accent2:'#e58bff'},
    blue:{bg:'#06101c',panel:'#0b1726',panel2:'#11243a',line:'#213a53',text:'#e4efff',muted:'#91a6bd',accent:'#55b7ff',accent2:'#4ee0d0'},
  };
  const c=palettes[theme];
  return StyleSheet.create({
    safe:{flex:1,backgroundColor:c.bg},flex:{flex:1},accent:{color:c.accent},brand:{color:c.text,fontSize:13,fontWeight:'800',marginRight:'auto'},themeButton:{height:32,paddingHorizontal:8,borderRadius:9,alignItems:'center',justifyContent:'center',backgroundColor:c.panel2,borderWidth:1,borderColor:c.line},top:{height:56,backgroundColor:c.panel,borderBottomWidth:1,borderBottomColor:c.line,flexDirection:'row',alignItems:'center',paddingHorizontal:12,gap:7},topButton:{width:34,height:34,borderRadius:9,alignItems:'center',justifyContent:'center',backgroundColor:c.panel2},topButtonText:{color:c.text,fontSize:18},modelButton:{height:34,paddingHorizontal:8,borderRadius:9,borderWidth:1,borderColor:c.line,backgroundColor:c.panel2,flexDirection:'row',alignItems:'center',gap:5},spark:{color:c.accent,fontSize:15},modelText:{color:c.text,fontSize:12,fontWeight:'600'},chevron:{color:c.muted,fontSize:16,marginLeft:1},onlineWrap:{flexDirection:'row',alignItems:'center',gap:5},onlineText:{color:c.muted,fontSize:10},dot:{width:7,height:7,borderRadius:6},dotOn:{backgroundColor:'#66d49a'},dotOff:{backgroundColor:'#e47777'},dotWait:{backgroundColor:'#d4b86d'},scroll:{paddingHorizontal:18,paddingTop:22,paddingBottom:22},scrollWelcome:{flexGrow:1,justifyContent:'center'},welcome:{alignItems:'center',paddingHorizontal:4,transform:[{translateY:-10}]},heroIcon:{width:56,height:56,borderRadius:18,backgroundColor:c.panel2,borderWidth:1,borderColor:c.line,alignItems:'center',justifyContent:'center',marginBottom:23},heroSpark:{fontSize:28,color:c.accent},eyebrow:{fontSize:9,letterSpacing:1.6,color:c.accent,fontWeight:'700',marginBottom:8},heading:{fontSize:30,fontWeight:'700',letterSpacing:-1,color:c.text},subheading:{fontSize:12,color:c.muted,lineHeight:19,textAlign:'center',maxWidth:340,marginTop:10,marginBottom:22},suggestions:{width:'100%',gap:8},suggestion:{height:42,borderWidth:1,borderColor:c.line,borderRadius:10,backgroundColor:c.panel,paddingHorizontal:13,alignItems:'center',flexDirection:'row'},suggestionText:{fontSize:12,color:c.text},arrow:{marginLeft:'auto',color:c.accent,fontSize:14},messageRow:{flexDirection:'row',gap:11,marginBottom:22,alignItems:'flex-start'},avatar:{width:30,height:30,borderRadius:16,alignItems:'center',justifyContent:'center'},avatarAI:{backgroundColor:c.panel2},avatarUser:{backgroundColor:c.panel2},avatarText:{fontSize:10,color:c.accent,fontWeight:'600'},messageBody:{flex:1,paddingTop:4},messageText:{color:c.text,fontSize:14,lineHeight:22},images:{marginTop:10},imageCard:{width:138,marginRight:9},image:{width:138,height:95,borderRadius:9,backgroundColor:c.panel2},imageTitle:{color:c.muted,fontSize:10,marginTop:4},sources:{marginTop:12,paddingTop:9,borderTopWidth:1,borderTopColor:c.line,gap:5},sourceHeading:{color:c.muted,fontSize:10,fontWeight:'700'},sourceLink:{color:c.accent2,fontSize:10},error:{color:'#f1a6aa',fontSize:12,backgroundColor:'#3a2328',padding:11,borderRadius:9,marginTop:10},composerWrap:{paddingHorizontal:12,paddingBottom:8},composer:{backgroundColor:c.panel,borderWidth:1,borderColor:c.line,borderRadius:14,paddingHorizontal:12,paddingTop:10,paddingBottom:8},input:{color:c.text,fontSize:14,minHeight:35,maxHeight:130,paddingTop:6,paddingBottom:5,textAlignVertical:'top'},composerBottom:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:3,gap:6},hint:{fontSize:10,color:c.muted,flexShrink:1},searchButton:{height:31,paddingHorizontal:7,borderRadius:8,borderWidth:1,borderColor:c.line,justifyContent:'center',backgroundColor:c.panel2},searchActive:{borderColor:c.accent},searchText:{fontSize:9,color:c.accent},send:{width:34,height:32,borderRadius:9,backgroundColor:c.accent,alignItems:'center',justifyContent:'center'},sendDisabled:{opacity:.4},sendText:{fontSize:21,color:c.bg,fontWeight:'700',marginTop:-2},stop:{height:32,paddingHorizontal:9,borderRadius:9,backgroundColor:'#c74454',alignItems:'center',justifyContent:'center'},stopText:{fontSize:11,color:'#fff',fontWeight:'700'},disclaimer:{textAlign:'center',fontSize:9,color:c.muted,marginTop:8},popover:{position:'absolute',top:57,left:58,width:250,borderRadius:12,borderWidth:1,borderColor:c.line,backgroundColor:c.panel,padding:6,elevation:9},popItem:{paddingHorizontal:11,paddingVertical:10,borderRadius:8},popTitle:{color:c.text,fontSize:13,fontWeight:'600'},popSub:{color:c.muted,fontSize:10,marginTop:4},overlay:{...StyleSheet.absoluteFill,flexDirection:'row'},scrim:{...StyleSheet.absoluteFill,backgroundColor:'#0008'},drawer:{width:285,maxWidth:'84%',height:'100%',backgroundColor:c.panel,paddingHorizontal:14,paddingTop:22,borderRightWidth:1,borderRightColor:c.line},drawerBrand:{color:c.text,fontSize:17,fontWeight:'700',marginBottom:24},newChat:{height:42,borderRadius:10,backgroundColor:c.accent,justifyContent:'center',paddingHorizontal:12},newChatText:{color:c.bg,fontSize:13,fontWeight:'600'},historyLabel:{color:c.muted,fontSize:10,fontWeight:'700',letterSpacing:1.4,marginTop:25,marginBottom:9},chatItem:{height:43,borderRadius:8,paddingHorizontal:10,flexDirection:'row',alignItems:'center',gap:8},chatSelected:{backgroundColor:c.panel2},chatTitle:{color:c.text,fontSize:12,flex:1},delete:{color:c.muted,fontSize:22,paddingHorizontal:5},localNote:{color:c.muted,fontSize:10,marginTop:'auto',paddingVertical:15,borderTopWidth:1,borderTopColor:c.line},
  });
};
