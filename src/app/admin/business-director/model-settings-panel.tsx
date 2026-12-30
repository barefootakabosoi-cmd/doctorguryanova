"use client";
import { useEffect, useState } from "react";

type Settings={
  provider:"gigachat"|"proxyapi"; model:string; inputCostPer1kMinor:number; outputCostPer1kMinor:number;
  maximumCostMinor:number; maxInputChars:number; maxOutputTokens:number;
  scope:"GIGACHAT_API_PERS"|"GIGACHAT_API_B2B"|"GIGACHAT_API_CORP";
};
type Snapshot={settings:Settings;configured:boolean;version:number;currency:string};
const empty:Settings={provider:"gigachat",model:"",inputCostPer1kMinor:0,outputCostPer1kMinor:0,maximumCostMinor:0,maxInputChars:50000,maxOutputTokens:1800,scope:"GIGACHAT_API_PERS"};
export default function ModelSettingsPanel(){
  const [settings,setSettings]=useState<Settings>(empty);
  const [version,setVersion]=useState(0);
  const [currency,setCurrency]=useState("RUB");
  const [models,setModels]=useState<string[]>([]);
  const [loading,setLoading]=useState(true);
  const [catalogLoading,setCatalogLoading]=useState(false);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const [message,setMessage]=useState<string|null>(null);
  const [configured,setConfigured]=useState(false);
  async function load(){
    setLoading(true);setError(null);
    try{
      const response=await fetch("/api/admin/business-director/model-settings",{credentials:"same-origin",cache:"no-store"});
      const data=await response.json() as Snapshot|{error?:string};
      if(!response.ok||!("settings" in data))throw new Error("Не удалось загрузить настройки модели.");
      setSettings(data.settings);setVersion(data.version);setCurrency(data.currency);setConfigured(data.configured);
    }catch(e){setError(e instanceof Error?e.message:"Ошибка загрузки");}
    finally{setLoading(false);}
  }
  useEffect(()=>{void load();},[]);
  async function loadModels(){
    setCatalogLoading(true);setError(null);setMessage(null);
    try{
      const response=await fetch(`/api/admin/business-director/model-catalog?provider=${settings.provider}&scope=${settings.scope}`,{credentials:"same-origin",cache:"no-store"});
      const data=await response.json() as {models?:string[];error?:string};
      if(!response.ok||!Array.isArray(data.models))throw new Error(data.error==="INTEGRATION_NOT_CONNECTED"?"Сначала подключите и проверьте этот провайдер в разделе «Интеграции».":"Не удалось получить каталог моделей.");
      setModels(data.models);
      setMessage(`Каталог получен: ${data.models.length} моделей. Запрос был только на чтение, генерация не запускалась.`);
    }catch(e){setError(e instanceof Error?e.message:"Каталог моделей недоступен.");}
    finally{setCatalogLoading(false);}
  }
  async function save(){
    setSaving(true);setError(null);setMessage(null);
    try{
      const response=await fetch("/api/admin/business-director/model-settings",{method:"PUT",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({settings,expectedVersion:version})});
      const data=await response.json() as {version?:number;error?:string};
      if(!response.ok||typeof data.version!=="number")throw new Error(data.error==="VERSION_CONFLICT"?"Профиль изменился в другой вкладке. Обновите настройки.":"Не удалось сохранить настройки модели.");
      setVersion(data.version);setConfigured(true);setMessage("Настройки модели сохранены. Диалог доступен и без месячного/дневного бюджета; при необходимости лимиты можно включить отдельно.");
    }catch(e){setError(e instanceof Error?e.message:"Сохранение не выполнено.");}
    finally{setSaving(false);}
  }
  const update=<K extends keyof Settings>(key:K,value:Settings[K])=>setSettings(current=>({...current,[key]:value}));
  return <section className="space-y-4 rounded-2xl border border-sage bg-white p-5 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-serif text-2xl text-pine">Модель AI Business Director</h2>
      <p className="mt-1 max-w-3xl text-sm leading-6 text-ink/60">Выбор провайдера, модели и тарифов. Настройки сохраняются в профиле этого бизнеса, а ключи остаются в зашифрованном хранилище.</p></div>
      <span className="rounded-full bg-sage px-3 py-1 text-xs text-pine">{configured?"Настроено":"Требует настройки"}</span>
    </div>
    {loading?<p className="text-sm text-ink/60">Загружаем…</p>:<>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block"><span className="mb-1.5 block text-xs text-ink/60">Провайдер</span>
          <select value={settings.provider} onChange={e=>{update("provider",e.target.value as Settings["provider"]);update("model","");setModels([]);}} className="w-full rounded-xl border border-sage bg-porcelain px-3 py-2.5 text-sm">
            <option value="gigachat">GigaChat</option><option value="proxyapi">ProxyAPI</option>
          </select></label>
        <label className="block"><span className="mb-1.5 block text-xs text-ink/60">Модель (выберите из каталога)</span>
          <select value={settings.model} onChange={e=>update("model",e.target.value)} className="w-full rounded-xl border border-sage bg-porcelain px-3 py-2.5 text-sm">
            <option value="">Сначала загрузите каталог моделей</option>{models.map(model=><option key={model} value={model}>{model}</option>)}
            {settings.model&&!models.includes(settings.model)?<option value={settings.model}>{settings.model} · сохранённая</option>:null}
          </select></label>
      </div>
      <div className="flex flex-wrap gap-3">
        <button type="button" onClick={()=>void loadModels()} disabled={catalogLoading} className="rounded-full border border-pine px-4 py-2 text-sm text-pine disabled:opacity-50">{catalogLoading?"Получаем каталог…":"Получить модели из API"}</button>
        {settings.provider==="gigachat"?<label className="flex items-center gap-2 text-sm text-ink/70">Тип доступа
          <select value={settings.scope} onChange={e=>update("scope",e.target.value as Settings["scope"])} className="rounded-lg border border-sage bg-porcelain px-2 py-1.5">
            <option value="GIGACHAT_API_PERS">Personal</option><option value="GIGACHAT_API_B2B">Business</option><option value="GIGACHAT_API_CORP">Corporate</option>
          </select></label>:<span className="self-center text-xs text-ink/50">Endpoint ProxyAPI задан безопасно на сервере.</span>}
      </div>
      <div className="rounded-xl bg-porcelain p-4">
        <h3 className="mb-3 text-sm font-semibold text-pine">Тарифы и ограничения</h3>
        <p className="mb-3 text-xs leading-5 text-ink/55">Укажите тариф провайдера вручную в минимальных денежных единицах за 1 000 токенов. Мы не подставляем выдуманные цены. Валюта профиля: {currency}.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {([
            ["inputCostPer1kMinor","Вход, за 1 000 токенов"],["outputCostPer1kMinor","Выход, за 1 000 токенов"],["maximumCostMinor","Максимальная стоимость запроса"],["maxInputChars","Максимум символов контекста"],["maxOutputTokens","Максимум выходных токенов"]
          ] as const).map(([key,label])=><label key={key} className="block"><span className="mb-1.5 block text-xs text-ink/60">{label}</span><input type="number" min="1" step="1" value={settings[key]||""} onChange={e=>update(key,Math.max(0,Number(e.target.value)||0))} className="w-full rounded-xl border border-sage bg-white px-3 py-2.5 text-sm" /></label>)}
        </div>
      </div>
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm leading-6 text-amber-900">
        <strong>Общий бюджет необязателен.</strong> Если месячный и дневной лимиты не заданы, диалог работает без этих ограничений. Максимальная стоимость одного запроса и лимиты контекста остаются активными. Позже можно включить общий бюджет и задать дневной и месячный пределы.
      </div>
      {error&&<p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {message&&<p role="status" className="rounded-xl bg-sage px-4 py-3 text-sm text-pine">{message}</p>}
      <button type="button" onClick={()=>void save()} disabled={saving||!settings.model||settings.inputCostPer1kMinor<1||settings.outputCostPer1kMinor<1||settings.maximumCostMinor<1} className="rounded-full bg-pine px-5 py-2.5 text-sm text-white disabled:opacity-50">{saving?"Сохраняем…":"Сохранить настройки модели"}</button>
    </>}
  </section>;
}
