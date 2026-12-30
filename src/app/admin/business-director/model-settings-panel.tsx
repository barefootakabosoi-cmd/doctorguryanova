"use client";
import { useEffect, useState } from "react";

type Settings={
  provider:"gigachat"|"proxyapi"; model:string;
  scope:"GIGACHAT_API_PERS"|"GIGACHAT_API_B2B"|"GIGACHAT_API_CORP";
};
type Snapshot={settings:Settings;configured:boolean;version:number;currency:string};
const empty:Settings={provider:"gigachat",model:"",scope:"GIGACHAT_API_PERS"};
export default function ModelSettingsPanel(){
  const [settings,setSettings]=useState<Settings>(empty);
  const [version,setVersion]=useState(0);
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
      setSettings(data.settings);setVersion(data.version);setConfigured(data.configured);
    }catch(e){setError(e instanceof Error?e.message:"Ошибка загрузки");}
    finally{setLoading(false);}
  }
  useEffect(()=>{void load();},[]);
  async function loadModels(){
    setCatalogLoading(true);setError(null);setMessage(null);
    try{
      const response=await fetch(`/api/admin/business-director/model-catalog?provider=${settings.provider}&scope=${settings.scope}`,{credentials:"same-origin",cache:"no-store"});
      const data=await response.json() as {models?:string[];error?:string};
      if(!response.ok||!Array.isArray(data.models))throw new Error(data.error==="INTEGRATION_NOT_CONNECTED"?"Сначала подключите и проверьте этого провайдера в разделе «Интеграции».":"Не удалось получить каталог моделей.");
      setModels(data.models);
      setMessage(`Каталог получен: ${data.models.length} моделей. Запрос был только на чтение, генерация не запускалась.`);
    }catch(e){setError(e instanceof Error?e.message:"Каталог моделей недоступен.");}
    finally{setCatalogLoading(false);}
  }
  async function save(){
    setSaving(true);setError(null);setMessage(null);
    try{
      const response=await fetch("/api/admin/business-director/model-settings",{method:"PUT",credentials:"same-origin",headers:{"Content-Type":"application/json"},body:JSON.stringify({settings,expectedVersion:version})});
      const data=await response.json() as {version?:number;error?:string;diagnosticId?:string};
      if(!response.ok||typeof data.version!=="number"){
        const detail=data.diagnosticId?` Код диагностики: ${data.diagnosticId}.`:data.error?` Код: ${data.error}.`:"";
        throw new Error((data.error==="VERSION_CONFLICT"?"Профиль изменился в другой вкладке. Обновите настройки.":"Не удалось сохранить настройки модели.")+detail);
      }
      setVersion(data.version);setConfigured(true);setMessage("Модель сохранена. Обязательных дневных, месячных и разовых денежных лимитов нет.");
    }catch(e){setError(e instanceof Error?e.message:"Сохранение не выполнено.");}
    finally{setSaving(false);}
  }
  const update=<K extends keyof Settings>(key:K,value:Settings[K])=>setSettings(current=>({...current,[key]:value}));
  return <section className="space-y-4 rounded-2xl border border-sage bg-white p-5 shadow-sm">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="font-serif text-2xl text-pine">Модель AI Business Director</h2>
      <p className="mt-1 max-w-3xl text-sm leading-6 text-ink/60">Выберите провайдера и модель. Денежные лимиты и ввод тарифов для работы диалога не требуются; расходы не запускаются автоматически никакими внешними действиями.</p></div>
      <span className="rounded-full bg-sage px-3 py-1 text-xs text-pine">{configured?"Настроено":"Требует настройки"}</span>
    </div>
    {loading?<p className="text-sm text-ink/60">Загружаем…</p>:<>
      <div className="grid gap-3 md:grid-cols-2">
        <label className="block"><span className="mb-1.5 block text-xs text-ink/60">Провайдер</span>
          <select value={settings.provider} onChange={e=>{update("provider",e.target.value as Settings["provider"]);update("model","");setModels([]);}} className="w-full rounded-xl border border-sage bg-porcelain px-3 py-2.5 text-sm">
            <option value="gigachat">GigaChat</option><option value="proxyapi">ProxyAPI</option>
          </select></label>
        <label className="block"><span className="mb-1.5 block text-xs text-ink/60">Модель</span>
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
      <p className="text-xs leading-5 text-ink/55">Технические параметры контекста применяются внутри системы автоматически. Финансовые ограничения выключены и не мешают диалогу.</p>
      {error&&<p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">{error}</p>}
      {message&&<p role="status" className="rounded-xl bg-sage px-4 py-3 text-sm text-pine">{message}</p>}
      <button type="button" onClick={()=>void save()} disabled={saving||!settings.model} className="rounded-full bg-pine px-5 py-2.5 text-sm text-white disabled:opacity-50">{saving?"Сохраняем…":"Сохранить настройки модели"}</button>
    </>}
  </section>;
}
