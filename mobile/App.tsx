import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, SafeAreaView,
  ScrollView, StatusBar, StyleSheet, Text, TextInput, View,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ScrollViewInstance } from 'react-native';
import { fetch as expoFetch } from 'expo/fetch';

const API = 'http://100.71.238.73:7860';
const MODEL2 = 'huihui_ai/qwen3.5-abliterated:2B-q4_K';
const MODEL4 = 'huihui_ai/qwen3.5-abliterated:4B-q4_K';
const STORE = 'radxa-chat-mobile-v1';
type Message = { role: 'user' | 'assistant'; content: string };
type Chat = { id: string; title: string; model: string; updated: number; messages: Message[]; requestId?: string; jobId?: string; jobStatus?: string };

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
  const [theme, setTheme] = useState<'cyber' | 'light' | 'midnight'>('cyber');
  const styles = s(theme);
  const scroll = useRef<ScrollViewInstance>(null);
  const watchers = useRef(new Set<string>());
  const loaded = useRef(false);
  const current = chats.find(c => c.id === active) || null;

  useEffect(() => {
    Promise.all([AsyncStorage.getItem(STORE), AsyncStorage.getItem('cyberdeck-theme')]).then(([value, savedTheme]) => { if (value) setChats(JSON.parse(value)); if (savedTheme === 'light' || savedTheme === 'midnight' || savedTheme === 'cyber') setTheme(savedTheme); loaded.current = true; }).catch(() => { loaded.current = true; });
    expoFetch(`${API}/api/health`).then(r => setOnline(r.ok)).catch(() => setOnline(false));
  }, []);
  useEffect(() => { if (loaded.current) AsyncStorage.setItem(STORE, JSON.stringify(chats)).catch(() => {}); }, [chats]);
  useEffect(() => { AsyncStorage.setItem('cyberdeck-theme', theme).catch(() => {}); }, [theme]);
  useEffect(() => { scroll.current?.scrollToEnd({ animated: true }); }, [current?.messages, busy]);

  const update = (id: string, messages: Message[]) => setChats(prev => prev.map(c => c.id === id ? { ...c, messages, updated: Date.now() } : c));
  const watchJob = async (initial: Chat) => {
    if (!initial.requestId || watchers.current.has(initial.id)) return;
    watchers.current.add(initial.id);
    try {
      let jobId = initial.jobId;
      if (!jobId) {
        const start = await expoFetch(`${API}/api/jobs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request_id: initial.requestId, model: initial.model, messages: initial.messages.slice(0, -1) }) });
        const data = await start.json(); if (!start.ok) throw new Error(data.error || `HTTP ${start.status}`); jobId = data.job_id;
        setChats(prev => prev.map(c => c.id === initial.id ? { ...c, jobId, jobStatus: data.status } : c));
      }
      while (true) {
        const response = await expoFetch(`${API}/api/jobs/${encodeURIComponent(jobId!)}`); if (!response.ok) throw new Error(`Сервер ответил ${response.status}`);
        const job = await response.json();
        setChats(prev => prev.map(c => c.id === initial.id ? { ...c, jobId, jobStatus: job.status, messages: [...c.messages.slice(0, -1), { role: 'assistant', content: job.answer || '' }] } : c));
        if (job.status === 'completed' || job.status === 'failed') { if (job.error) setError(job.error); break; }
        await new Promise(resolve => setTimeout(resolve, 900));
      }
    } catch (e: any) { setError(e?.message || 'Связь с Radxa потеряна. Ответ продолжится на сервере.'); }
    finally { watchers.current.delete(initial.id); }
  };
  useEffect(() => { if (loaded.current) chats.filter(c => c.requestId && c.jobStatus !== 'completed' && c.jobStatus !== 'failed').forEach(c => { void watchJob(c); }); }, [chats.length, loaded.current]);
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
    const queued: Chat = { ...base, model: chosenModel, messages: next, requestId, jobId: undefined, jobStatus: 'starting' };
    if (!current) { setChats(prev => [queued, ...prev]); setActive(id); } else setChats(prev => prev.map(c => c.id === id ? queued : c));
    setBusy(true); await watchJob(queued); setBusy(false);
  };
  const deleteChat = (id: string) => { setChats(prev => prev.filter(c => c.id !== id)); if (active === id) setActive(null); };

  return <SafeAreaView style={styles.safe}>
    <StatusBar barStyle={theme==='light' ? 'dark-content' : 'light-content'} />
    <View style={styles.top}>
      <Pressable style={styles.topButton} onPress={() => setDrawer(true)}><Text style={styles.topButtonText}>☰</Text></Pressable>
      <Text style={styles.brand}>CyberDeck AI</Text>
      <Pressable style={styles.modelButton} onPress={() => setModelMenu(v => !v)}><Text style={styles.spark}>✦</Text><Text style={styles.modelText}>{chosenModel.includes(':2B') ? 'Qwen 2B' : 'Qwen 4B'}</Text><Text style={styles.chevron}>⌄</Text></Pressable>
      <Pressable style={styles.themeButton} onPress={() => setTheme(t => t === 'cyber' ? 'light' : t === 'light' ? 'midnight' : 'cyber')}><Text style={styles.onlineText}>{theme === 'light' ? '☼' : theme === 'midnight' ? '☾' : '◐'}</Text></Pressable><View style={styles.onlineWrap}><View style={[styles.dot, online === true ? styles.dotOn : online === false ? styles.dotOff : styles.dotWait]} /><Text style={styles.onlineText}>{online === true ? 'Radxa' : online === false ? 'Офлайн' : '…'}</Text></View>
    </View>
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView ref={scroll} contentContainerStyle={[styles.scroll, !current && styles.scrollWelcome]} keyboardShouldPersistTaps="handled">
        {!current || current.messages.length === 0 ? <View style={styles.welcome}>
          <View style={styles.heroIcon}><Text style={styles.heroSpark}>✦</Text></View>
          <Text style={styles.eyebrow}>CYBERDECK AI · МОДЕЛЬ НА RADXA</Text>
          <Text style={styles.heading}>Чем помочь?</Text>
          <Text style={styles.subheading}>Чат работает напрямую с вашим сервером. История хранится только на этом телефоне.</Text>
          <View style={styles.suggestions}>
            <Pressable style={styles.suggestion} onPress={() => setDraft('Объясни простыми словами, как работает оперативная память.')}><Text style={styles.suggestionText}>Объяснить тему</Text><Text style={styles.arrow}>↗</Text></Pressable>
            <Pressable style={styles.suggestion} onPress={() => setDraft('Напиши Python-функцию для ')}><Text style={styles.suggestionText}>Помочь с кодом</Text><Text style={styles.arrow}>↗</Text></Pressable>
            <Pressable style={styles.suggestion} onPress={() => setDraft('Переведи на английский: ')}><Text style={styles.suggestionText}>Перевести текст</Text><Text style={styles.arrow}>↗</Text></Pressable>
          </View>
        </View> : current.messages.map((m, i) => <View key={`${current.id}-${i}`} style={styles.messageRow}>
          <View style={[styles.avatar, m.role === 'assistant' ? styles.avatarAI : styles.avatarUser]}><Text style={styles.avatarText}>{m.role === 'assistant' ? '✦' : 'Вы'}</Text></View>
          <View style={styles.messageBody}>{m.content ? <Text selectable style={styles.messageText}>{m.content}</Text> : ['starting','queued','running'].includes(current.jobStatus || '') && i === current.messages.length - 1 ? <ActivityIndicator color="#54f2cf" /> : null}</View>
        </View>)}
        {!!error && <Text style={styles.error}>{error}</Text>}
      </ScrollView>
      <View style={styles.composerWrap}>
        <View style={styles.composer}><TextInput value={draft} onChangeText={setDraft} placeholder="Напишите сообщение…" placeholderTextColor="#777984" multiline style={styles.input} editable={!busy} returnKeyType="default" />
          <View style={styles.composerBottom}><Text style={styles.hint}>Модель: {chosenModel.includes(':2B') ? 'быстрее' : 'умнее'}</Text>
            <Pressable disabled={!draft.trim() || busy} style={[styles.send, (!draft.trim() || busy) && styles.sendDisabled]} onPress={send}><Text style={styles.sendText}>↑</Text></Pressable>
          </View>
        </View>
        <Text style={styles.disclaimer}>Ответы генерируются локально на Radxa</Text>
      </View>
    </KeyboardAvoidingView>
    {modelMenu && <View style={styles.popover}><Pressable style={styles.popItem} onPress={() => selectModel(MODEL2)}><Text style={styles.popTitle}>Qwen 2B</Text><Text style={styles.popSub}>Быстрые повседневные ответы</Text></Pressable><Pressable style={styles.popItem} onPress={() => selectModel(MODEL4)}><Text style={styles.popTitle}>Qwen 4B</Text><Text style={styles.popSub}>Сложные задачи и анализ</Text></Pressable></View>}
    {drawer && <View style={styles.overlay}><Pressable style={styles.scrim} onPress={() => setDrawer(false)} /><View style={styles.drawer}><Text style={styles.drawerBrand}>✦  CyberDeck AI</Text><Pressable style={styles.newChat} onPress={newChat}><Text style={styles.newChatText}>＋  Новый чат</Text></Pressable><Text style={styles.historyLabel}>ИСТОРИЯ</Text><ScrollView>{chats.map(c => <Pressable key={c.id} style={[styles.chatItem, c.id === active && styles.chatSelected]} onPress={() => { setActive(c.id); setDrawer(false); }}><Text numberOfLines={1} style={styles.chatTitle}>{c.title || 'Новый чат'}</Text><Text style={styles.delete} onPress={() => deleteChat(c.id)}>×</Text></Pressable>)}</ScrollView><Text style={styles.localNote}>История только на телефоне</Text></View></View>}
  </SafeAreaView>;
}

const s = (theme: 'cyber' | 'light' | 'midnight') => StyleSheet.create({
  safe:{flex:1,backgroundColor:theme==='light'?'#eef5f7':theme==='midnight'?'#0d0c15':'#080d12'},flex:{flex:1},brand:{color:theme==='light'?'#172b32':'#e4f7f8',fontSize:13,fontWeight:'800',marginRight:'auto'},themeButton:{height:32,width:32,borderRadius:9,alignItems:'center',justifyContent:'center',backgroundColor:theme==='light'?'#e2eef1':'#12202a',borderWidth:1,borderColor:theme==='light'?'#ccdde2':'#1c3540'},top:{height:56,backgroundColor:theme==='light'?'#ffffff':theme==='midnight'?'#14121f':'#0e171e',borderBottomWidth:1,borderBottomColor:theme==='light'?'#ccdde2':theme==='midnight'?'#342944':'#1c3540',flexDirection:'row',alignItems:'center',paddingHorizontal:12,gap:8},topButton:{width:34,height:34,borderRadius:9,alignItems:'center',justifyContent:'center',backgroundColor:theme==='light'?'#e7f0f3':'#12202a'},topButtonText:{color:theme==='light'?'#172b32':'#e4f7f8',fontSize:18},modelButton:{height:34,paddingHorizontal:8,borderRadius:9,borderWidth:1,borderColor:theme==='light'?'#ccdde2':'#1c3540',backgroundColor:theme==='light'?'#ffffff':'#12202a',flexDirection:'row',alignItems:'center',gap:5},spark:{color:theme==='light'?'#007f72':'#54f2cf',fontSize:15},modelText:{color:theme==='light'?'#172b32':'#e4f7f8',fontSize:12,fontWeight:'600'},chevron:{color:'#898a94',fontSize:16,marginLeft:1},onlineWrap:{flexDirection:'row',alignItems:'center',gap:5},onlineText:{color:theme==='light'?'#5b747d':'#75949c',fontSize:10},dot:{width:7,height:7,borderRadius:6},dotOn:{backgroundColor:'#66d49a'},dotOff:{backgroundColor:'#e47777'},dotWait:{backgroundColor:'#d4b86d'},scroll:{paddingHorizontal:18,paddingTop:22,paddingBottom:22},scrollWelcome:{flexGrow:1,justifyContent:'center'},welcome:{alignItems:'center',paddingHorizontal:4,transform:[{translateY:-10}]},heroIcon:{width:56,height:56,borderRadius:18,backgroundColor:theme==='light'?'#ffffff':'#12202a',borderWidth:1,borderColor:theme==='light'?'#ccdde2':'#1c3540',alignItems:'center',justifyContent:'center',marginBottom:23},heroSpark:{fontSize:28,color:theme==='light'?'#007f72':'#54f2cf'},eyebrow:{fontSize:9,letterSpacing:1.6,color:theme==='light'?'#007f72':'#54f2cf',fontWeight:'700',marginBottom:8},heading:{fontSize:30,fontWeight:'700',letterSpacing:-1,color:theme==='light'?'#172b32':'#e4f7f8'},subheading:{fontSize:12,color:theme==='light'?'#5b747d':'#75949c',lineHeight:19,textAlign:'center',maxWidth:340,marginTop:10,marginBottom:22},suggestions:{width:'100%',gap:8},suggestion:{height:42,borderWidth:1,borderColor:theme==='light'?'#ccdde2':'#1c3540',borderRadius:10,backgroundColor:theme==='light'?'#ffffff':'#0e171e',paddingHorizontal:13,alignItems:'center',flexDirection:'row'},suggestionText:{fontSize:12,color:theme==='light'?'#172b32':'#e4f7f8'},arrow:{marginLeft:'auto',color:theme==='light'?'#007f72':'#54f2cf',fontSize:14},messageRow:{flexDirection:'row',gap:11,marginBottom:22,alignItems:'flex-start'},avatar:{width:30,height:30,borderRadius:16,alignItems:'center',justifyContent:'center'},avatarAI:{backgroundColor:theme==='light'?'#d6eeeb':'#102a2a'},avatarUser:{backgroundColor:theme==='light'?'#e2eaf0':'#12202a'},avatarText:{fontSize:10,color:theme==='light'?'#007f72':'#54f2cf',fontWeight:'600'},messageBody:{flex:1,paddingTop:4},messageText:{color:theme==='light'?'#172b32':'#e4f7f8',fontSize:14,lineHeight:22},error:{color:'#f1a6aa',fontSize:12,backgroundColor:'#3a2328',padding:11,borderRadius:9,marginTop:10},composerWrap:{paddingHorizontal:12,paddingBottom:8},composer:{backgroundColor:theme==='light'?'#ffffff':theme==='midnight'?'#14121f':'#0e171e',borderWidth:1,borderColor:theme==='light'?'#ccdde2':'#1c3540',borderRadius:14,paddingHorizontal:12,paddingTop:10,paddingBottom:8},input:{color:theme==='light'?'#172b32':'#e4f7f8',fontSize:14,minHeight:35,maxHeight:130,paddingTop:6,paddingBottom:5,textAlignVertical:'top'},composerBottom:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',marginTop:3},hint:{fontSize:10,color:theme==='light'?'#5b747d':'#75949c'},send:{width:34,height:32,borderRadius:9,backgroundColor:theme==='light'?'#007f72':'#54f2cf',alignItems:'center',justifyContent:'center'},sendDisabled:{opacity:.4},sendText:{fontSize:21,color:'#061316',fontWeight:'700',marginTop:-2},disclaimer:{textAlign:'center',fontSize:9,color:theme==='light'?'#5b747d':'#75949c',marginTop:8},popover:{position:'absolute',top:57,left:58,width:250,borderRadius:12,borderWidth:1,borderColor:theme==='light'?'#ccdde2':'#1c3540',backgroundColor:theme==='light'?'#ffffff':'#0e171e',padding:6,elevation:9},popItem:{paddingHorizontal:11,paddingVertical:10,borderRadius:8},popTitle:{color:theme==='light'?'#172b32':'#e4f7f8',fontSize:13,fontWeight:'600'},popSub:{color:theme==='light'?'#5b747d':'#75949c',fontSize:10,marginTop:4},overlay:{...StyleSheet.absoluteFill,flexDirection:'row'},scrim:{...StyleSheet.absoluteFill,backgroundColor:'#0008'},drawer:{width:285,maxWidth:'84%',height:'100%',backgroundColor:theme==='light'?'#ffffff':theme==='midnight'?'#14121f':'#0e171e',paddingHorizontal:14,paddingTop:22,borderRightWidth:1,borderRightColor:theme==='light'?'#ccdde2':'#1c3540'},drawerBrand:{color:theme==='light'?'#172b32':'#e4f7f8',fontSize:17,fontWeight:'700',marginBottom:24},newChat:{height:42,borderRadius:10,backgroundColor:theme==='light'?'#007f72':'#54f2cf',justifyContent:'center',paddingHorizontal:12},newChatText:{color:'#061316',fontSize:13,fontWeight:'600'},historyLabel:{color:theme==='light'?'#5b747d':'#75949c',fontSize:10,fontWeight:'700',letterSpacing:1.4,marginTop:25,marginBottom:9},chatItem:{height:43,borderRadius:8,paddingHorizontal:10,flexDirection:'row',alignItems:'center',gap:8},chatSelected:{backgroundColor:theme==='light'?'#e7f0f3':'#12202a'},chatTitle:{color:theme==='light'?'#172b32':'#e4f7f8',fontSize:12,flex:1},delete:{color:'#90919a',fontSize:22,paddingHorizontal:5},localNote:{color:theme==='light'?'#5b747d':'#75949c',fontSize:10,marginTop:'auto',paddingVertical:15,borderTopWidth:1,borderTopColor:theme==='light'?'#ccdde2':'#1c3540'},
});
