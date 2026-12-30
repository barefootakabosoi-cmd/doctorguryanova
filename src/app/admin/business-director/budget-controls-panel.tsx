"use client";
import { useEffect, useState } from "react";

type Provider = "gigachat" | "proxyapi";
type LimitSettings = { enabled:boolean; monthlyLimitMinor:number; dailyLimitMinor:number; warningPercent:50|80|90 };
type Usage = { monthlySpentMinor:number; dailySpentMinor:number; monthlyReservedMinor:number; dailyReservedMinor:number };
type Snapshot = {
  settings:Record<Provider,LimitSettings>;
  usage:Record<Provider,Usage>;
  connected:Record<Provider,boolean>;
  budgetConfigured:Record<Provider,boolean>;
  version:number;
  currency:string;
};
const providers:Provider[]=["gigachat","proxyapi"];
const empty=():LimitSettings=>({enabled:false,monthlyLimitMinor:0,dailyLimitMinor:0,warningPercent:80});
const money=(minor:number,currency:string)=>new Intl.NumberFormat("ru-RU",{style:"currency",currency,maximumFractionDigits:2}).format(minor/100);
const toMinor=(major:string)=>Math.max(0,Math.round((Number(major)||0)*100));
const fromMinor=(minor:number)=>minor>0?(minor/100).toString():"";

export default function BudgetControlsPanel(){
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null);
  const [provider,setProvider]=useState<Provider>("gigachat");
  const [draft,setDraft]=useState<LimitSettings>(empty());
  const [loading,setLoading]=useState(true);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [message,setMessage]=useState<string|null>(null);
  async function load(){
    setLoading(true);setError(null);
    try{
      const response=await fetch("/api/admin/business-director/budget-controls",{credentials:"same-origin",cache:"no-store"});
      const data=await response.json() as Snapshot|{error?:string};
      if(!response.ok||!("settings" in data))throw new Error("Не удалось загрузить бюджеты и лимиты.");
      setSnapshot(data);setDraft(data.settings[provider]??empty());
    }catch(e){setError(e instanceof Error?e.message:"Ошибка загрузки лимитов.");}
    finally{setLoading(false);}
  }
  useEffect(()=>{void load();},[]);
  useEffect(()=>{if(snapshot)setDraft(snapshot.settings[provider]??empty());},[provider,snapshot]);
  const update=(key:keyof LimitSettings,value:LimitSettings[keyof LimitSettings])=>setDraft(current=>({...current,[key]:value}));
  async function save(){
    if(!snapshot)return;
    setSaving(true);setError(null);setMessage(null);
    try{
      const response=await fetch("/api/admin/business-director/budget-controls",{method:"PUT",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({
        provider,settings:draft,expectedVersion:snapshot.version,
      })});
      const data=await response.json() as {version?:number;error?:string};
      if(!response.ok||typeof data.version!=="number"){
        const messages:Record<string,string>={VERSION_CONFLICT:"Профиль изменился в другой вкладке. Обновите данные.",PROVIDER_NOT_CONNECTED:"Сначала подключите и проверьте этот провайдер в разделе «Интеграции».",MODEL_NOT_CONFIGURED:"Сначала выберите модель и сохраните её настройки в блоке выше."};
        throw new Error(messages[data.error??""]??"Не удалось сохранить лимиты.");
      }
      setSnapshot(current=>current?({...current,version:data.version!,settings:{...current.settings,[provider]:draft},budgetConfigured:{...current.budgetConfigured,[provider]:draft.enabled}}):current);
      setMessage(draft.enabled?"Лимиты сохранены и подтверждены. Платные запросы разрешены только в их пределах.":"Лимиты сохранены, провайдер приостановлен; платная генерация заблокирована.");
    }catch(e){setError(e instanceof Error?e.message:"Сохранение не выполнено.");}
    finally{setSaving(false);}
  }
  const usage=snapshot?.usage[provider]??{monthlySpentMinor:0,dailySpentMinor:0,monthlyReservedMinor:0,dailyReservedMinor:0};
  const monthlyUsed=usage.monthlySpentMinor+usage.monthlyReservedMinor;
  const dailyUsed=usage.dailySpentMinor+usage.dailyReservedMinor;
  const monthlyPercent=draft.monthlyLimitMinor>0?Math.min(100,monthlyUsed/draft.monthlyLimitMinor*100):0;
  const dailyPercent=draft.dailyLimitMinor>0?Math.min(100,dailyUsed/draft.dailyLimitMinor*100):0;
  const warning=Math.max(monthlyPercent,dailyPercent)>=draft.warningPercent;
  return <section className="space-y-4 rounded-2xl border border-sage bg-white p-5 shadow-sm">
    <div><h2 className="font-serif text-2xl text-pine">Бюджеты и лимиты AI</h2>
      <p className="mt-1 max-w-3xl text-sm leading-6 text-ink/60">Отдельные ограничения для GigaChat и ProxyAPI. Лимит на месяц и скользящие 24 часа проверяется сервером до обращения к модели. Все суммы вводятся в валюте бизнеса.</p></div>
    {loading?<p className="text-sm text-ink/60">Загружаем лимиты…</p>:snapshot?<>
      <div className="flex flex-wrap gap-2">
        {providers.map(item=><button key={item} type="button" onClick={()=>setProvider(item)} className={`rounded-full px-4 py-2 text-sm ${provider===item?"bg-pine text-white":"border border-sage text-pine"}`}>{item==="gigachat"?"GigaChat":"ProxyAPI"}</button>)}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className={`rounded-full px-3 py-1 ${snapshot.connected[provider]?"bg-sage text-pine":"bg-amber-50 text-amber-900"}`}>{snapshot.connected[provider]?"Провайдер подключён":"Провайдер не подключён"}</span>
        <span className={`rounded-full px-3 py-1 ${snapshot.budgetConfigured[provider]?"bg-sage text-pine":"bg-porcelain text-ink/60"}`}>{snapshot.budgetConfigured[provider]?"Политика бюджета настроена":"Политика бюджета не активна"}</span>
      </div>
      <label className="flex items-center gap-3 rounded-xl border border-sage p-3 text-sm text-ink">
        <input type="checkbox" checked={draft.enabled} onChange={e=>update("enabled",e.target.checked)} className="h-4 w-4 accent-pine"/>
        <span><strong>Разрешить платные запросы этому провайдеру</strong><span className="block text-xs text-ink/55">Выключение немедленно приостанавливает политику и блокирует новые генерации.</span></span>
      </label>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="block"><span className="mb-1.5 block text-xs text-ink/60">Месячный бюджет ({snapshot.currency})</span><input type="number" min="0" step="0.01" value={fromMinor(draft.monthlyLimitMinor)} onChange={e=>update("monthlyLimitMinor",toMinor(e.target.value))} className="w-full rounded-xl border border-sage bg-porcelain px-3 py-2.5 text-sm"/></label>
        <label className="block"><span className="mb-1.5 block text-xs text-ink/60">Лимит за любые 24 часа ({snapshot.currency})</span><input type="number" min="0" step="0.01" value={fromMinor(draft.dailyLimitMinor)} onChange={e=>update("dailyLimitMinor",toMinor(e.target.value))} className="w-full rounded-xl border border-sage bg-porcelain px-3 py-2.5 text-sm"/></label>
        <label className="block"><span className="mb-1.5 block text-xs text-ink/60">Порог предупреждения</span><select value={draft.warningPercent} onChange={e=>update("warningPercent",Number(e.target.value) as 50|80|90)} className="w-full rounded-xl border border-sage bg-porcelain px-3 py-2.5 text-sm"><option value={50}>50%</option><option value={80}>80%</option><option value={90}>90%</option></select></label>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-xl bg-porcelain p-4"><div className="flex justify-between gap-2 text-sm"><span>Расход за месяц</span><strong>{money(monthlyUsed,snapshot.currency)} / {money(draft.monthlyLimitMinor,snapshot.currency)}</strong></div><div className="mt-3 h-2 overflow-hidden rounded-full bg-sage"><div className="h-full rounded-full bg-pine" style={{width:`${monthlyPercent}%`}}/></div><p className="mt-2 text-xs text-ink/55">Учтены подтверждённые расходы и активные резервы.</p></div>
        <div className="rounded-xl bg-porcelain p-4"><div className="flex justify-between gap-2 text-sm"><span>Расход за 24 часа</span><strong>{money(dailyUsed,snapshot.currency)} / {money(draft.dailyLimitMinor,snapshot.currency)}</strong></div><div className="mt-3 h-2 overflow-hidden rounded-full bg-sage"><div className="h-full rounded-full bg-pine" style={{width:`${dailyPercent}%`}}/></div><p className="mt-2 text-xs text-ink/55">Скользящее окно последних 24 часов.</p></div>
      </div>
      {warning&&<p role="status" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">Достигнут порог предупреждения. При достижении 100% новые запросы будут остановлены.</p>}
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900"><strong>Жёсткая остановка.</strong> Сервер не отправит новый запрос, если прогнозируемый расход превысит месячный или суточный лимит. Лимит одной генерации и ограничение токенов задаются в блоке «Модель AI Business Director» выше.</div>
      {error&&<p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {message&&<p role="status" className="rounded-xl bg-sage px-4 py-3 text-sm text-pine">{message}</p>}
      <button type="button" onClick={()=>void save()} disabled={saving||(draft.enabled&&(draft.monthlyLimitMinor<1||draft.dailyLimitMinor<1||draft.dailyLimitMinor>draft.monthlyLimitMinor))} className="rounded-full bg-pine px-5 py-2.5 text-sm text-white disabled:opacity-50">{saving?"Сохраняем…":draft.enabled?"Сохранить и подтвердить лимиты":"Сохранить и приостановить провайдера"}</button>
      {draft.enabled&&draft.dailyLimitMinor>draft.monthlyLimitMinor&&<p className="text-xs text-red-700">Суточный лимит не может быть выше месячного.</p>}
    </>:<div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <p>{error??"Настройки лимитов пока недоступны. Проверьте подключение и повторите загрузку."}</p>
      <button type="button" onClick={()=>void load()} disabled={loading} className="mt-3 rounded-full border border-amber-700 px-4 py-2 text-sm disabled:opacity-50">Повторить загрузку</button>
    </div>}
  </section>;
}
