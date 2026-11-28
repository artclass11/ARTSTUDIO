import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Sparkles, LayoutTemplate, Building2, Plug, Send, CalendarClock, Copy, Check, BookOpenText,
  Plus, Trash2, ExternalLink, Instagram, Youtube, Facebook, Linkedin, Globe2,
  LoaderCircle, WandSparkles, MessageCircle, ArrowUpRight, CircleCheck, AlertCircle,
  Link2, RefreshCw, FileText, Clapperboard, Layers3, Image, Mail, ChevronRight
} from "lucide-react";

type Brand = {
  businessName:string; industry:string; description:string; audience:string; location:string;
  tone:string; language:string; goal:string; website:string; contactHandle:string; cta:string;
  primaryColor:string; offers:string;
};
type ContentPayload = {
  title?:string; hook?:string; caption?:string; hashtags?:string[]; cta?:string;
  script?:string; visualDirection?:string; slides?:{heading:string;body:string}[]; videoScenes?:{heading?:string;body?:string;visual?:string;seconds?:number}[];
};
type ContentItem = {
  id:string; platform:string; format:string; brief:string; payload:ContentPayload;
  status:string; created_at:string; scheduled_at?:string; platform_url?:string;
  last_error?:string; model?:string; rendered_video_url?:string; video_duration?:number; has_voiceover?:boolean;
};
type Provider = {id:string;name:string;kind:string;base_url:string;model:string};
type McpServer = {id:string;name:string;url:string;tools:any[]};

const blankBrand:Brand = {
  businessName:"Your business",industry:"Local business",
  description:"Tell us what you sell or what service you provide.",
  audience:"People who may need your products or services",location:"",
  tone:"Friendly and clear",language:"English",goal:"Get more enquiries",
  website:"",contactHandle:"@amormagics",cta:"Message us to learn more",
  primaryColor:"#d6f17c",offers:""
};
const platforms = ["Instagram","Facebook","TikTok","YouTube","LinkedIn","X"];
const formats = [
  {id:"post",label:"Social post",sub:"Caption + hashtags",icon:FileText},
  {id:"reel",label:"Reel / Short",sub:"Hook + voiceover script",icon:Clapperboard},
  {id:"carousel",label:"Carousel",sub:"5–7 slide sequence",icon:Layers3},
  {id:"story",label:"Story",sub:"Quick vertical story",icon:Image},
  {id:"ad",label:"Promotion",sub:"Offer-led creative copy",icon:WandSparkles},
  {id:"email",label:"Email",sub:"Customer email copy",icon:Mail}
];

async function api<T=any>(url:string, init:RequestInit={}):Promise<T> {
  const response = await fetch(url,{...init,headers:{"content-type":"application/json",...(init.headers||{})}});
  const data = await response.json().catch(()=>({}));
  if (!response.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data as T;
}
function Field({label,children}:{label:string;children:ReactNode}) {
  return <label className="block space-y-2"><span className="text-sm font-medium text-[#dfe2d8]">{label}</span>{children}</label>;
}
function Status({value}:{value:string}) {
  const sent = value === "sent";
  const running = value === "publishing";
  return <span className={"inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold " + (sent ? "bg-[#d6f17c]/15 text-[#d6f17c]" : running ? "bg-blue-400/10 text-blue-300" : "bg-[#34372f] text-[#c6cabb]")}>
    {sent ? <CircleCheck size={12}/> : running ? <LoaderCircle className="animate-spin" size={12}/> : null}
    {value.replaceAll("_"," ")}
  </span>;
}

export default function App() {
  const [section,setSection] = useState("create");
  const [brand,setBrand] = useState<Brand>(blankBrand);
  const [providers,setProviders] = useState<Provider[]>([]);
  const [mcpServers,setMcpServers] = useState<McpServer[]>([]);
  const [items,setItems] = useState<ContentItem[]>([]);
  const [publishStatus,setPublishStatus] = useState({configured:false,mode:"webhook-bridge"});
  const [providerId,setProviderId] = useState("");
  const [platform,setPlatform] = useState("Instagram");
  const [format,setFormat] = useState("post");
  const [brief,setBrief] = useState("");
  const [result,setResult] = useState<ContentItem|null>(null);
  const [loading,setLoading] = useState(false);
  const [savingBrand,setSavingBrand] = useState(false);
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const [providerForm,setProviderForm] = useState({name:"",kind:"openai-compatible",baseUrl:"https://api.openai.com/v1",model:"gpt-4.1-mini",apiKey:""});
  const [mcpForm,setMcpForm] = useState({name:"",url:"",bearerToken:""});
  const [mcpLoading,setMcpLoading] = useState(false);
  const [scheduleAt,setScheduleAt] = useState("");
  const [demoLoading,setDemoLoading] = useState(false);
  const [renderingVideoId,setRenderingVideoId] = useState("");
  const [voiceoverFiles,setVoiceoverFiles] = useState<Record<string,File>>({});
  const [visualFiles,setVisualFiles] = useState<Record<string,File[]>>({});

  const refresh = async () => {
    const [b,p,m,c,s] = await Promise.all([
      api<Brand>("/api/brand"),api<Provider[]>("/api/providers"),api<McpServer[]>("/api/mcp"),
      api<ContentItem[]>("/api/content"),api("/api/publishing/status")
    ]);
    setBrand(b);setProviders(p);setMcpServers(m);setItems(c);setPublishStatus(s);
    if (!providerId && p.length) setProviderId(p[0].id);
  };
  useEffect(()=>{refresh().catch(e=>setError(e.message));},[]);
  const latest = useMemo(()=>items.slice(0,5),[items]);

  const saveBrand = async () => {
    setSavingBrand(true);setError("");setMessage("");
    try { const saved=await api<Brand>("/api/brand",{method:"PUT",body:JSON.stringify(brand)});setBrand(saved);setMessage("Brand profile saved. New content will use these details."); }
    catch(e:any){setError(e.message);}
    finally{setSavingBrand(false);}
  };
  const generate = async () => {
    if (!providerId) {setError("Connect an AI model in AI & tools before creating content.");setSection("connect");return;}
    if (!brief.trim()) {setError("Describe what you want to create.");return;}
    setLoading(true);setError("");setMessage("");setResult(null);
    try {
      const created=await api<ContentItem>("/api/content/generate",{method:"POST",body:JSON.stringify({providerId,brief,platform,format})});
      setResult(created);await refresh();setMessage("Your content is ready and saved as a draft.");
    } catch(e:any){setError(e.message);}
    finally{setLoading(false);}
  };
  const copyText = async (value:string) => {
    await navigator.clipboard.writeText(value);setMessage("Copied to clipboard.");
  };
  const saveProvider = async () => {
    setError("");setMessage("");
    try {
      const p=await api<Provider>("/api/providers",{method:"POST",body:JSON.stringify(providerForm)});
      setProviders(old=>[p,...old]);setProviderId(p.id);setProviderForm({...providerForm,name:"",apiKey:""});
      setMessage("AI model connected. You can test it below.");
    } catch(e:any){setError(e.message);}
  };
  const testProvider = async (id:string) => {
    setError("");setMessage("Testing model connection…");
    try {const r=await api("/api/providers/"+id+"/test",{method:"POST",body:"{}"});setMessage(r.ok?"Model connection works.":"Model responded, but did not return the expected test phrase.");}
    catch(e:any){setError(e.message);setMessage("");}
  };
  const addMcp = async () => {
    setMcpLoading(true);setError("");setMessage("");
    try {const server=await api<McpServer>("/api/mcp/connect",{method:"POST",body:JSON.stringify(mcpForm)});setMcpServers(old=>[server,...old]);setMcpForm({name:"",url:"",bearerToken:""});setMessage("MCP server connected. Its tools are now available to inspect.");}
    catch(e:any){setError(e.message);}
    finally{setMcpLoading(false);}
  };
  const removeProvider = async (id:string) => {try{await api("/api/providers/"+id,{method:"DELETE"});setProviders(old=>old.filter(p=>p.id!==id));if(providerId===id)setProviderId("");}catch(e:any){setError(e.message);}};
  const removeMcp = async (id:string) => {try{await api("/api/mcp/"+id,{method:"DELETE"});setMcpServers(old=>old.filter(p=>p.id!==id));}catch(e:any){setError(e.message);}};
  const publish = async (id:string) => {
    setError("");setMessage("Sending to the publishing bridge…");
    try {const r=await api("/api/content/"+id+"/publish",{method:"POST",body:"{}"});setMessage(r.status==="sent"?"Publication confirmed by the bridge.":"Request accepted, waiting for platform confirmation.");await refresh();}
    catch(e:any){setError(e.message);setMessage("");await refresh();}
  };
  const renderVideo = async (item:ContentItem) => {
    setRenderingVideoId(item.id);setError("");setMessage("");
    try {
      const file = voiceoverFiles[item.id];
      let voiceoverDataUrl = "";
      if (file) {
        if (file.size > 24 * 1024 * 1024) throw new Error("Keep the voiceover file under 24 MB.");
        voiceoverDataUrl = await new Promise<string>((resolve,reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error("Could not read the selected voiceover file."));
          reader.readAsDataURL(file);
        });
      }
      const selectedVisuals = visualFiles[item.id] || [];
      if (selectedVisuals.length > 8 || selectedVisuals.reduce((sum,file)=>sum+file.size,0) > 24 * 1024 * 1024) throw new Error("Choose up to 8 images with 24 MB total size.");
      const visualDataUrls = await Promise.all(selectedVisuals.map(file=>new Promise<string>((resolve,reject)=>{
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("Could not read one of the selected images."));
        reader.readAsDataURL(file);
      })));
      const rendered = await api("/api/content/"+encodeURIComponent(item.id)+"/render-video",{
        method:"POST",body:JSON.stringify({voiceoverDataUrl,visualDataUrls})
      });
      await refresh();
      setMessage(rendered.hasVoiceover ? "MP4 तयार आहे — नैसर्गिक व्हॉइसओव्हरसह." : "MP4 तयार आहे. हा व्हिडिओ सध्या silent आहे; voiceover जोडून पुन्हा render करू शकता.");
    } catch(e:any) { setError(e.message); }
    finally { setRenderingVideoId(""); }
  };

  const loadTukaramDemo = async () => {
    setDemoLoading(true);setError("");setMessage("");
    try {
      await api("/api/demo/sant-tukaram/load",{method:"POST",body:"{}"});
      await refresh();
      setMessage("संत तुकाराम गाथा डेमो तयार आहे. १ पोस्ट, १ कॅरोसेल आणि २ व्हिडिओ ड्राफ्ट्स जोडले आहेत. Video Studio मधून MP4 तयार करा.");
      setSection("publishing");
    } catch(e:any) { setError(e.message); }
    finally { setDemoLoading(false); }
  };
  const schedule = async (id:string) => {
    setError("");setMessage("");
    try {await api("/api/content/"+id+"/schedule",{method:"POST",body:JSON.stringify({scheduledAt:new Date(scheduleAt).toISOString()})});setMessage("Content scheduled.");await refresh();}
    catch(e:any){setError(e.message);}
  };

  const nav = [
    {id:"create",label:"Create content",icon:Sparkles},
    {id:"demo",label:"Demo pack",icon:BookOpenText},
    {id:"brand",label:"Your brand",icon:Building2},
    {id:"connect",label:"AI & tools",icon:Plug},
    {id:"publishing",label:"Publishing",icon:Send}
  ];
  const PageIcon = nav.find(n=>n.id===section)?.icon || Sparkles;

  return <div className="min-h-screen bg-[#10110f] text-[#eeefe9]">
    <div className="flex min-h-screen">
      <aside className="hidden w-[248px] shrink-0 flex-col border-r border-[#30332b] bg-[#141611] px-5 py-6 md:flex">
        <div className="mb-12 flex items-center gap-3 px-1">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d6f17c] text-[#171a12]"><Sparkles size={21}/></div>
          <div><div className="display-font text-lg font-extrabold tracking-tight">ARTSTUDIO</div><div className="eyebrow">Brand content engine</div></div>
        </div>
        <div className="eyebrow mb-3 px-2">Workspace</div>
        <nav className="space-y-1">
          {nav.map(item=><button key={item.id} onClick={()=>{setSection(item.id);setError("");setMessage("");}} className={"flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-semibold transition " +(section===item.id?"bg-[#d6f17c] text-[#161a11]":"text-[#b3b8aa] hover:bg-[#22251e] hover:text-white")}><item.icon size={17}/>{item.label}{section===item.id?<ChevronRight className="ml-auto" size={15}/>:null}</button>)}
        </nav>
        <div className="mt-auto space-y-4">
          <div className="rounded-2xl border border-[#34372f] bg-[#1a1d17] p-4">
            <div className="eyebrow mb-2">Built around your brand</div>
            <p className="text-sm leading-6 text-[#c4c9bb]">One brand profile. Many platforms. Your content, your voice.</p>
            <button onClick={()=>setSection("brand")} className="mt-3 inline-flex items-center gap-2 text-sm font-bold text-[#d6f17c]">Personalize it <ArrowUpRight size={14}/></button>
          </div>
          <a href="https://www.instagram.com/amormagics/" target="_blank" rel="noreferrer" className="flex items-center gap-2 px-2 text-sm text-[#b7bdad] hover:text-[#d6f17c]"><Instagram size={16}/> Contact @amormagics <ExternalLink size={13}/></a>
          <div className="px-2 text-xs text-[#72786b]">ARTSTUDIO · early access</div>
        </div>
      </aside>

      <main className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex h-[76px] items-center justify-between border-b border-[#30332b] bg-[#10110f]/95 px-5 backdrop-blur-xl md:px-9">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#d6f17c] text-[#171a12] md:hidden"><Sparkles size={18}/></div>
            <div><div className="display-font text-lg font-bold">{nav.find(n=>n.id===section)?.label}</div><div className="hidden text-xs text-[#8c9284] sm:block">A calm, simple space to grow your brand.</div></div>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden rounded-full border border-[#363a30] px-3 py-1.5 text-xs text-[#aeb5a3] sm:inline-flex">{brand.businessName || "Your workspace"}</span>
            <button onClick={()=>refresh().catch(e=>setError(e.message))} className="btn-quiet flex items-center gap-2 !px-3 !py-2 text-xs"><RefreshCw size={14}/> Refresh</button>
          </div>
        </header>

        <div className="mx-auto max-w-[1180px] px-5 py-7 md:px-9 md:py-10">
          <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
            <div><div className="eyebrow mb-2">ARTSTUDIO WORKSPACE</div><h1 className="display-font text-3xl font-extrabold tracking-tight md:text-[38px]">{section==="create"?"Make something people remember.":section==="video"?"Turn a script into a real video.":section==="brand"?"Make it sound like you.":section==="demo"?"Explore a Marathi demo.":section==="connect"?"Bring your favourite tools.":"One place for what goes live."}</h1><p className="mt-2 max-w-2xl text-sm leading-6 text-[#9da294]">{section==="create"?"Tell us what your business needs today. ARTSTUDIO will shape it around your brand.":section==="video"?"Render 1080×1920 MP4 Reels and Shorts from your scripts. Add a real voice recording for narration.":section==="brand"?"Share a few simple details once. Every new post will use your business identity.":section==="demo"?"A ready-made Marathi content pack based on Sant Tukaram Gatha, including two renderable video drafts.":section==="connect"?"Choose your AI model and connect useful tools. Your API keys stay on your server.":"Review drafts, schedule them, and send them through your publishing bridge."}</p></div>
            <div className="flex items-center gap-2 rounded-full border border-[#34372f] bg-[#181a16] px-3 py-2 text-xs text-[#c1c7b6]"><span className="h-2 w-2 rounded-full bg-[#d6f17c]"/>{providers.length} AI model{providers.length===1?"":"s"} connected</div>
          </div>

          {error?<div className="mb-5 flex items-start gap-2 rounded-xl border border-red-400/30 bg-red-400/10 p-3 text-sm text-red-200"><AlertCircle className="mt-0.5 shrink-0" size={16}/>{error}</div>:null}
          {message?<div className="mb-5 flex items-start gap-2 rounded-xl border border-[#d6f17c]/20 bg-[#d6f17c]/10 p-3 text-sm text-[#e5f6b6]"><CircleCheck className="mt-0.5 shrink-0" size={16}/>{message}</div>:null}

          {section==="create" && <div className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(340px,.85fr)]">
            <section className="panel p-5 md:p-7">
              <div className="mb-6 flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d6f17c]/10 text-[#d6f17c]"><WandSparkles size={20}/></div><div><h2 className="font-bold">What are we creating today?</h2><p className="text-xs text-[#92998a]">No prompt engineering. Just tell us in your words.</p></div></div>
              <div className="mb-5 grid grid-cols-2 gap-3">
                <Field label="Where will it go?"><select className="field" value={platform} onChange={e=>setPlatform(e.target.value)}>{platforms.map(p=><option key={p}>{p}</option>)}</select></Field>
                <Field label="Content type"><select className="field" value={format} onChange={e=>setFormat(e.target.value)}>{formats.map(f=><option key={f.id} value={f.id}>{f.label}</option>)}</select></Field>
              </div>
              <div className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-3">
                {formats.map(f=><button key={f.id} onClick={()=>setFormat(f.id)} className={"rounded-xl border px-3 py-3 text-left transition "+(format===f.id?"border-[#d6f17c]/70 bg-[#d6f17c]/10":"border-[#34372f] bg-[#141611] hover:border-[#616858]")}><f.icon className={format===f.id?"text-[#d6f17c]":"text-[#9da494]"} size={17}/><div className="mt-2 text-sm font-semibold">{f.label}</div><div className="mt-0.5 text-[11px] text-[#818879]">{f.sub}</div></button>)}
              </div>
              <Field label="Describe what you need"><textarea className="field min-h-[144px] resize-y leading-6" placeholder="Example: Announce our new weekend brunch menu. Make it warm, local and inviting. Mention that families are welcome." value={brief} onChange={e=>setBrief(e.target.value)}/></Field>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-[#858c7d]"><span>Using {brand.businessName} · {brand.language} · {brand.tone}</span><span>{brief.length}/3000</span></div>
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-[#30332b] pt-5">
                <div className="text-xs text-[#a3aa98]">{providers.length? "Model: "+(providers.find(p=>p.id===providerId)?.name || "Choose a model"):"Connect an AI model to begin."}</div>
                <button className="btn-primary inline-flex items-center gap-2" onClick={generate} disabled={loading}>{loading?<LoaderCircle size={16} className="animate-spin"/>:<Sparkles size={16} />}{loading?"Creating…":"Create content"}</button>
              </div>
            </section>
            <aside className="space-y-5">
              <div className="panel p-5">
                <div className="eyebrow mb-2">YOUR BRAND PROFILE</div><div className="display-font text-2xl font-extrabold">{brand.businessName}</div><p className="mt-2 text-sm leading-6 text-[#a6ad9a]">{brand.description}</p>
                <div className="mt-4 flex flex-wrap gap-2"><span className="rounded-full bg-[#272b22] px-3 py-1 text-xs text-[#cbd2bf]">{brand.industry}</span><span className="rounded-full bg-[#272b22] px-3 py-1 text-xs text-[#cbd2bf]">{brand.language}</span><span className="rounded-full bg-[#272b22] px-3 py-1 text-xs text-[#cbd2bf]">{brand.tone}</span></div>
                <button onClick={()=>setSection("brand")} className="mt-5 inline-flex items-center gap-2 text-sm font-bold text-[#d6f17c]">Edit brand profile <ArrowUpRight size={14}/></button>
              </div>
              <div className="panel p-5">
                <div className="flex items-center justify-between"><div className="eyebrow">RECENT CONTENT</div><button onClick={()=>setSection("publishing")} className="text-xs text-[#d6f17c]">View all</button></div>
                <div className="mt-3 space-y-3">{latest.length?latest.map(item=><div key={item.id} className="flex items-start justify-between gap-3 border-b border-[#30332b] pb-3 last:border-0 last:pb-0"><div className="min-w-0"><div className="truncate text-sm font-semibold">{item.payload?.title || item.brief}</div><div className="mt-1 text-xs text-[#858c7d]">{item.platform} · {item.format}</div></div><Status value={item.status}/></div>):<p className="py-4 text-sm text-[#8d9485]">Your first content draft will appear here.</p>}</div>
              </div>
              <div className="rounded-2xl border border-[#3b402f] bg-[#1b1f16] p-5"><div className="flex items-center gap-2 text-[#d6f17c]"><MessageCircle size={17}/><span className="text-sm font-bold">Need a hand?</span></div><p className="mt-2 text-sm leading-6 text-[#c0c6b6]">Talk to the ARTSTUDIO team on Instagram.</p><a href="https://www.instagram.com/amormagics/" target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-2 text-sm font-bold text-[#d6f17c]">@amormagics <ArrowUpRight size={14}/></a></div>
            </aside>
          </div>}

          {section==="brand" && <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
            <section className="panel p-5 md:p-7">
              <div className="mb-6"><div className="eyebrow mb-2">STEP 01 · YOUR BUSINESS</div><h2 className="text-xl font-bold">Tell us about your brand</h2><p className="mt-1 text-sm text-[#92998a]">You don't need a marketing plan. Just fill in what you know.</p></div>
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Business / brand name"><input className="field" value={brand.businessName} onChange={e=>setBrand({...brand,businessName:e.target.value})}/></Field>
                <Field label="Business type"><input className="field" placeholder="Restaurant, salon, shop, architect…" value={brand.industry} onChange={e=>setBrand({...brand,industry:e.target.value})}/></Field>
                <div className="sm:col-span-2"><Field label="What does your business do?"><textarea className="field min-h-[90px]" value={brand.description} onChange={e=>setBrand({...brand,description:e.target.value})}/></Field></div>
                <Field label="Who are your customers?"><input className="field" value={brand.audience} onChange={e=>setBrand({...brand,audience:e.target.value})}/></Field>
                <Field label="Your city / service area"><input className="field" placeholder="e.g. Nashik, Maharashtra" value={brand.location} onChange={e=>setBrand({...brand,location:e.target.value})}/></Field>
                <Field label="Brand voice"><select className="field" value={brand.tone} onChange={e=>setBrand({...brand,tone:e.target.value})}>{["Friendly and clear","Premium and refined","Playful and energetic","Expert and trustworthy","Warm and personal","Minimal and modern","Bold and direct"].map(v=><option>{v}</option>)}</select></Field>
                <Field label="Content language"><select className="field" value={brand.language} onChange={e=>setBrand({...brand,language:e.target.value})}>{["English","Marathi","Hindi","English + Marathi","English + Hindi","Spanish","French","Arabic","Other / specify in brief"].map(v=><option>{v}</option>)}</select></Field>
                <Field label="Main business goal"><select className="field" value={brand.goal} onChange={e=>setBrand({...brand,goal:e.target.value})}>{["Get more enquiries","Increase store visits","Sell products","Book appointments","Build brand awareness","Educate customers","Grow a community"].map(v=><option>{v}</option>)}</select></Field>
                <Field label="Website / online shop"><input className="field" placeholder="https://" value={brand.website} onChange={e=>setBrand({...brand,website:e.target.value})}/></Field>
                <Field label="Social/contact handle"><input className="field" value={brand.contactHandle} onChange={e=>setBrand({...brand,contactHandle:e.target.value})}/></Field>
                <Field label="Default call to action"><input className="field" value={brand.cta} onChange={e=>setBrand({...brand,cta:e.target.value})}/></Field>
                <div className="sm:col-span-2"><Field label="Products, services, offers or things to remember"><textarea className="field min-h-[90px]" placeholder="Add current offers, signature products, important details, things the AI should not say…" value={brand.offers} onChange={e=>setBrand({...brand,offers:e.target.value})}/></Field></div>
              </div>
              <div className="mt-7 flex justify-end border-t border-[#30332b] pt-5"><button className="btn-primary inline-flex items-center gap-2" onClick={saveBrand} disabled={savingBrand}>{savingBrand?<LoaderCircle className="animate-spin" size={16}/>:<Check size={16}/>}Save brand profile</button></div>
            </section>
            <aside className="panel h-fit p-5"><div className="eyebrow mb-3">LIVE BRAND CARD</div><div className="rounded-2xl bg-[#d6f17c] p-5 text-[#171a12]"><div className="text-xs font-bold uppercase tracking-[.15em] opacity-60">{brand.industry || "Your industry"}</div><div className="display-font mt-8 text-2xl font-extrabold">{brand.businessName || "Your brand"}</div><p className="mt-2 text-sm leading-6 opacity-80">{brand.description || "Your business, in your words."}</p><div className="mt-7 border-t border-[#171a12]/20 pt-3 text-xs font-bold">{brand.cta}</div></div><p className="mt-4 text-xs leading-5 text-[#858c7d]">This profile is reused across every content format, so your business stays recognizable.</p></aside>
          </div>}

          {section==="connect" && <div className="grid gap-6 xl:grid-cols-2">
            <section className="panel p-5 md:p-7">
              <div className="mb-6 flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d6f17c]/10 text-[#d6f17c]"><Plug size={19}/></div><div><h2 className="font-bold">Connect an AI model</h2><p className="text-xs text-[#92998a]">Use your own API key and choose the model you prefer.</p></div></div>
              <div className="space-y-4">
                <Field label="Provider type"><select className="field" value={providerForm.kind} onChange={e=>setProviderForm({...providerForm,kind:e.target.value,baseUrl:e.target.value==="google"?"https://generativelanguage.googleapis.com/v1beta":e.target.value==="anthropic"?"https://api.anthropic.com":e.target.value==="ollama"?"http://127.0.0.1:11434/v1":"https://api.openai.com/v1"})}><option value="openai-compatible">OpenAI-compatible API</option><option value="anthropic">Anthropic</option><option value="google">Google Gemini</option><option value="ollama">Ollama (local)</option></select></Field>
                <Field label="Connection name"><input className="field" placeholder="e.g. My writing model" value={providerForm.name} onChange={e=>setProviderForm({...providerForm,name:e.target.value})}/></Field>
                <Field label="Model ID"><input className="field" placeholder="e.g. gpt-4.1-mini, claude-sonnet…" value={providerForm.model} onChange={e=>setProviderForm({...providerForm,model:e.target.value})}/></Field>
                <Field label="API base URL"><input className="field" value={providerForm.baseUrl} onChange={e=>setProviderForm({...providerForm,baseUrl:e.target.value})}/></Field>
                <Field label={providerForm.kind==="ollama"?"API key (optional)":"API key"}><input className="field" type="password" autoComplete="off" placeholder={providerForm.kind==="ollama"?"Usually not required":"Paste your provider key"} value={providerForm.apiKey} onChange={e=>setProviderForm({...providerForm,apiKey:e.target.value})}/></Field>
                <button className="btn-primary flex w-full items-center justify-center gap-2" onClick={saveProvider}><Plus size={16}/>Save model connection</button>
                <p className="text-xs leading-5 text-[#858c7d]">Keys are encrypted on the server. This setup is intended for a private deployment; never put API keys in frontend code.</p>
              </div>
              {providers.length>0?<div className="mt-7 border-t border-[#30332b] pt-5"><div className="eyebrow mb-3">CONNECTED MODELS</div><div className="space-y-3">{providers.map(p=><div key={p.id} className="flex items-center justify-between gap-3 rounded-xl border border-[#363a30] bg-[#13150f] p-3"><div className="min-w-0"><div className="truncate text-sm font-bold">{p.name}</div><div className="mt-1 truncate text-xs text-[#8f9687]">{p.model} · {p.kind}</div></div><div className="flex shrink-0 gap-2"><button className="btn-quiet !px-2.5 !py-2 text-xs" onClick={()=>testProvider(p.id)}>Test</button><button title="Remove provider" className="rounded-lg p-2 text-[#959b8c] hover:bg-red-400/10 hover:text-red-300" onClick={()=>removeProvider(p.id)}><Trash2 size={15}/></button></div></div>)}</div></div>:null}
            </section>
            <section className="panel p-5 md:p-7">
              <div className="mb-6 flex items-center gap-3"><div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#d6f17c]/10 text-[#d6f17c]"><Link2 size={19}/></div><div><h2 className="font-bold">Connect MCP tools</h2><p className="text-xs text-[#92998a]">Link business systems and useful tools over MCP.</p></div></div>
              <div className="space-y-4">
                <Field label="Connection name"><input className="field" placeholder="e.g. Product catalogue" value={mcpForm.name} onChange={e=>setMcpForm({...mcpForm,name:e.target.value})}/></Field>
                <Field label="MCP endpoint URL"><input className="field" placeholder="https://example.com/mcp" value={mcpForm.url} onChange={e=>setMcpForm({...mcpForm,url:e.target.value})}/></Field>
                <Field label="Bearer token (optional)"><input className="field" type="password" autoComplete="off" placeholder="Token for protected MCP server" value={mcpForm.bearerToken} onChange={e=>setMcpForm({...mcpForm,bearerToken:e.target.value})}/></Field>
                <button className="btn-primary flex w-full items-center justify-center gap-2" onClick={addMcp} disabled={mcpLoading}>{mcpLoading?<LoaderCircle className="animate-spin" size={16}/>:<Plus size={16}/>}Connect MCP server</button>
                <p className="text-xs leading-5 text-[#858c7d]">ARTSTUDIO uses the official MCP TypeScript client and Streamable HTTP transport. HTTP is allowed for localhost tests; remote endpoints must use HTTPS.</p>
              </div>
              {mcpServers.length>0?<div className="mt-7 border-t border-[#30332b] pt-5"><div className="eyebrow mb-3">CONNECTED MCP SERVERS</div><div className="space-y-3">{mcpServers.map(s=><div key={s.id} className="rounded-xl border border-[#363a30] bg-[#13150f] p-3"><div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate text-sm font-bold">{s.name}</div><div className="mt-1 truncate text-xs text-[#858c7d]">{s.url}</div></div><button onClick={()=>removeMcp(s.id)} className="rounded-lg p-2 text-[#959b8c] hover:bg-red-400/10 hover:text-red-300"><Trash2 size={15}/></button></div><div className="mt-3 flex flex-wrap gap-1.5">{(s.tools||[]).map((t:any)=><span key={t.name} title={t.description} className="rounded-md bg-[#292d24] px-2 py-1 text-[11px] text-[#c7ceba]">{t.name}</span>)}</div><div className="mt-2 text-[11px] text-[#747b6c]">{(s.tools||[]).length} tools discovered</div></div>)}</div></div>:null}
            </section>
          </div>}

          {section==="demo" && <div className="space-y-6">
            <section className="panel overflow-hidden">
              <div className="grid gap-6 p-5 md:grid-cols-[minmax(0,1fr)_300px] md:p-7">
                <div>
                  <div className="eyebrow mb-2">ARTSTUDIO · MARATHI DEMO</div>
                  <h2 className="display-font text-3xl font-extrabold">संत तुकाराम गाथा</h2>
                  <p className="mt-3 max-w-2xl text-sm leading-7 text-[#aab1a0]">पहिल्या डेमोसाठी संत तुकाराम महाराजांच्या ‘जे का रंजले गांजले’ या अभंगावर आधारित मराठी पोस्ट, कॅरोसेल आणि दोन व्हिडिओ ड्राफ्ट्स तयार केले आहेत. Video Studio मधून त्यांचे MP4 व्हिडिओ तयार करा.</p>
                  <a href="https://archive.org/details/sant-tukaram-gatha" target="_blank" rel="noreferrer" className="mt-4 inline-flex items-center gap-2 text-sm font-semibold text-[#d6f17c]">मूळ गाथा पाहा <ExternalLink size={14}/></a>
                  <div className="mt-6 flex flex-wrap gap-2">
                    <span className="rounded-full bg-[#262a21] px-3 py-1.5 text-xs text-[#c7ceb9]">मराठी</span>
                    <span className="rounded-full bg-[#262a21] px-3 py-1.5 text-xs text-[#c7ceb9]">१ सोशल पोस्ट</span>
                    <span className="rounded-full bg-[#262a21] px-3 py-1.5 text-xs text-[#c7ceb9]">१ कॅरोसेल</span>
                    <span className="rounded-full bg-[#262a21] px-3 py-1.5 text-xs text-[#c7ceb9]">२ MP4-ready व्हिडिओ</span>
                  </div>
                  <button className="btn-primary mt-6 inline-flex items-center gap-2" onClick={loadTukaramDemo} disabled={demoLoading}>{demoLoading?<LoaderCircle size={16} className="animate-spin"/>:<Plus size={16}/>}डेमो ड्राफ्ट्स जोडा</button>
                  <p className="mt-3 text-xs leading-5 text-[#828a7a]">डेमो तुमच्या कंटेंट क्यूमध्ये ड्राफ्ट म्हणून जोडला जाईल. विद्यमान कस्टम ब्रँड प्रोफाइल बदलला जाणार नाही.</p><button className="btn-quiet mt-3 inline-flex items-center gap-2" onClick={()=>setSection("video")}><Clapperboard size={15}/>Video Studio उघडा</button>
                </div>
                <div className="rounded-2xl border border-[#373b30] bg-[#141611] p-5">
                  <div className="eyebrow mb-3">DEMO THEME</div>
                  <div className="display-font text-2xl font-extrabold leading-tight">करुणा हीच खरी भक्ती.</div>
                  <div className="mt-4 h-1 w-14 rounded-full bg-[#d6f17c]"/>
                  <p className="mt-4 text-sm leading-6 text-[#aeb5a4]">दुःखात असलेल्या व्यक्तीला आपले मानणे, तिचे म्हणणे ऐकणे आणि शक्य तिथे मदत करणे.</p>
                  <div className="mt-5 border-t border-[#34382f] pt-4 text-xs text-[#818878]">स्रोत: संत तुकाराम गाथा · ‘जे का रंजले गांजले’</div>
                </div>
              </div>
            </section>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="panel p-5"><div className="eyebrow mb-2">01 · INSTAGRAM POST</div><h3 className="font-bold">खरा साधुपणा कुठे दिसतो?</h3><p className="mt-2 text-sm leading-6 text-[#aeb5a4]">माणुसकी, करुणा आणि दुःखी व्यक्तीला आपले मानण्याचा संदेश.</p><div className="mt-4 rounded-xl bg-[#d6f17c] p-4 text-[#171a12]"><div className="text-xs font-bold uppercase tracking-wider opacity-60">SANT TUKARAM · ABHANG</div><div className="display-font mt-3 text-xl font-extrabold leading-relaxed">जे का रंजले गांजले ।<br/>त्यासी म्हणे जो आपुले ॥</div><div className="mt-3 text-xs font-semibold opacity-70">करुणा · माणुसकी · सज्जनता</div></div></div>
              <div className="panel p-5"><div className="eyebrow mb-2">02 · INSTAGRAM CAROUSEL</div><h3 className="font-bold">देव कुठे दिसतो?</h3><p className="mt-2 text-sm leading-6 text-[#aeb5a4]">५ स्लाइड्स: अभंगातील विचार, साधा भावार्थ आणि दैनंदिन कृती.</p><div className="mt-4 grid grid-cols-5 gap-1.5">{["खरा साधुपणा?","अभंगातील विचार","करुणा म्हणजे?","आज काय करू?","विचार कृतीत"].map((label,i)=><div key={label} className="flex aspect-[3/4] items-end rounded-lg bg-[#262a21] p-2 text-[10px] font-bold leading-tight text-[#e8eadf]"><span>{String(i+1).padStart(2,"0")}<br/>{label}</span></div>)}</div></div>
              <div className="panel p-5"><div className="eyebrow mb-2">03 · INSTAGRAM REEL</div><h3 className="font-bold">खरा साधू कोण?</h3><p className="mt-2 text-sm leading-6 text-[#aeb5a4]">३०–३५ सेकंदांचा व्हॉइसओव्हर, ५ शॉट्स आणि ऑन-स्क्रीन मजकूर.</p><div className="mt-4 rounded-xl bg-[#141611] p-4 text-sm leading-6 text-[#d5d9cc]">“देव कुठे शोधता? … अडचणीत असलेल्या माणसाला आपले मानणे, त्याचे दुःख समजून घेणे आणि शक्य तिथे मदत करणे — हीच खरी सज्जनता.”</div></div>
              <div className="panel p-5"><div className="eyebrow mb-2">04 · YOUTUBE SHORT</div><h3 className="font-bold">मन लोण्यासारखं मऊ असावं</h3><p className="mt-2 text-sm leading-6 text-[#aeb5a4]">४५–६० सेकंदांची मराठी स्क्रिप्ट, दृश्य योजना आणि शेवटचा स्रोत क्रेडिट.</p><div className="mt-4 rounded-xl bg-[#141611] p-4 text-sm leading-6 text-[#d5d9cc]">“कोमल मन म्हणजे कमकुवतपणा नाही; ती खरी ताकद आहे.” — रोजच्या वागण्यात करुणा आणण्याचा विचार.</div></div>
            </div>
            <div className="rounded-2xl border border-[#34382f] bg-[#171a14] p-4 text-xs leading-5 text-[#9ba291]">स्रोत नोंद: Internet Archive वरील ‘संत तुकाराम गाथा’ आयटममध्ये मराठी भाषा आणि Public Domain Mark 1.0 अशी नोंद दिसते. डेमोमध्ये अभंगाच्या मर्यादित ओळी व स्वतंत्र भावार्थ वापरले आहेत. अंतिम व्यावसायिक वापरापूर्वी निवडलेल्या स्कॅन/आवृत्तीची नोंद स्वतः तपासा.</div>
          </div>}
          {section==="video" && <div className="space-y-6">
            <section className="panel p-5 md:p-7">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#d6f17c]/10 text-[#d6f17c]"><Clapperboard size={21}/></div>
                <div><div className="eyebrow mb-2">LOCAL VIDEO STUDIO</div><h2 className="text-xl font-bold">Script → vertical MP4</h2><p className="mt-2 max-w-3xl text-sm leading-6 text-[#aeb5a4]">ARTSTUDIO renders animated 1080×1920 scene cards with gentle camera motion and your brand identity. Select a natural voice recording to include narration. The renderer runs locally with FFmpeg; no video-generation credits or paid render API are used.</p></div>
              </div>
              <div className="mt-5 rounded-xl border border-[#34382f] bg-[#141611] p-4 text-xs leading-5 text-[#9ba291]">Voice is optional. Without an audio file the exported MP4 is silent. ARTSTUDIO does not claim to synthesize a natural Marathi voice yet. Install FFmpeg in your environment before rendering.</div>
            </section>
            {items.filter(item=>["reel","short","video"].includes(item.format.toLowerCase())).length ? items.filter(item=>["reel","short","video"].includes(item.format.toLowerCase())).map(item=><section key={item.id} className="panel p-5 md:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0"><div className="eyebrow mb-2">{item.platform} · {item.format.toUpperCase()}</div><h3 className="text-lg font-bold">{item.payload?.title || item.brief}</h3><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#aeb5a4]">{item.payload?.script || item.payload?.hook || item.brief}</p></div>
                <Status value={item.status}/>
              </div>
              <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_260px]">
                <div>
                  {item.rendered_video_url ? <div className="space-y-3">
                    <video className="max-h-[620px] w-full rounded-xl border border-[#34382f] bg-black" src={item.rendered_video_url} controls playsInline/>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-[#9da494]"><span>{item.video_duration || 0}s</span><span>{item.has_voiceover?"Voiceover included":"Silent video"}</span><a className="font-semibold text-[#d6f17c]" href={item.rendered_video_url} download>Download MP4</a></div>
                  </div> : <div className="flex aspect-[9/16] max-h-[430px] items-center justify-center rounded-xl border border-dashed border-[#42483a] bg-[#13150f] p-6 text-center"><div><Clapperboard className="mx-auto text-[#d6f17c]" size={28}/><p className="mt-3 font-semibold">MP4 not rendered yet</p><p className="mt-1 text-xs text-[#858c7d]">Your scene design will be generated from this script.</p></div></div>}
                </div>
                <div className="flex flex-col gap-3">
                  <label className="text-sm font-semibold text-[#dfe2d8]" htmlFor={"visual-"+item.id}>Business photos / product images</label>
                  <input id={"visual-"+item.id} className="field text-xs" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={e=>setVisualFiles(old=>({...old,[item.id]:Array.from(e.target.files || []).slice(0,8)}))}/>
                  <p className="text-xs leading-5 text-[#858c7d]">{visualFiles[item.id]?.length ? visualFiles[item.id].length+" images selected" : "Optional · JPG, PNG or WebP · up to 8 images"}</p>
                  <label className="text-sm font-semibold text-[#dfe2d8]" htmlFor={"voice-"+item.id}>Optional voiceover recording</label>
                  <input id={"voice-"+item.id} className="field text-xs" type="file" accept="audio/*" onChange={e=>{const selected=e.target.files?.[0];setVoiceoverFiles(old=>{const next={...old};if(selected)next[item.id]=selected;else delete next[item.id];return next;});}}/>
                  <p className="text-xs leading-5 text-[#858c7d]">{voiceoverFiles[item.id]?.name || "MP3, WAV, M4A, OGG or WebM · max 24 MB"}</p>
                  <button className="btn-primary mt-auto flex items-center justify-center gap-2" onClick={()=>renderVideo(item)} disabled={renderingVideoId===item.id}>{renderingVideoId===item.id?<LoaderCircle className="animate-spin" size={16}/>:<Clapperboard size={16}/>} {renderingVideoId===item.id?"Rendering MP4…":"Render MP4"}</button>
                  <p className="text-[11px] leading-5 text-[#777f70]">Re-render after selecting a new voiceover to replace the previous video file.</p>
                </div>
              </div>
            </section>) : <section className="panel p-10 text-center"><Clapperboard className="mx-auto text-[#d6f17c]" size={28}/><h3 className="mt-4 font-bold">No video drafts yet</h3><p className="mt-2 text-sm text-[#8d9485]">Load the Sant Tukaram demo pack or create a Reel / Short draft first.</p><button className="btn-primary mt-4" onClick={()=>setSection("demo")}>Open Marathi demo</button></section>}
          </div>}
          {section==="publishing" && <div className="space-y-6">
            <div className="grid gap-4 md:grid-cols-3">
              <div className="panel p-5"><div className="eyebrow">CONTENT DRAFTS</div><div className="display-font mt-2 text-3xl font-extrabold">{items.length}</div><p className="mt-1 text-xs text-[#858c7d]">Created in this workspace</p></div>
              <div className="panel p-5"><div className="eyebrow">SCHEDULED</div><div className="display-font mt-2 text-3xl font-extrabold">{items.filter(i=>i.status==="scheduled").length}</div><p className="mt-1 text-xs text-[#858c7d]">Waiting for publish time</p></div>
              <div className="panel p-5"><div className="eyebrow">PUBLISHING BRIDGE</div><div className="mt-3 flex items-center gap-2 text-sm font-bold">{publishStatus.configured?<><span className="h-2 w-2 rounded-full bg-[#d6f17c]"/>Connected</>:<><span className="h-2 w-2 rounded-full bg-amber-300"/>Not configured</>}</div><p className="mt-2 text-xs leading-5 text-[#858c7d]">Connect an approved publishing adapter with SOCIAL_PUBLISH_WEBHOOK_URL.</p></div>
            </div>
            <div className="panel overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#30332b] p-5"><div><h2 className="font-bold">Your content queue</h2><p className="mt-1 text-xs text-[#8d9485]">Publish-now and scheduled content, with confirmed status.</p></div><button className="btn-quiet flex items-center gap-2 text-xs" onClick={()=>refresh().catch(e=>setError(e.message))}><RefreshCw size={13}/>Refresh queue</button></div>
              <div className="divide-y divide-[#30332b]">{items.length?items.map(item=><div key={item.id} className="p-5">
                <div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-bold">{item.payload?.title || item.brief}</h3><Status value={item.status}/></div><div className="mt-1 text-xs text-[#858c7d]">{item.platform} · {item.format} · {new Date(item.created_at).toLocaleString()}</div><p className="mt-3 max-w-3xl whitespace-pre-wrap text-sm leading-6 text-[#c2c8b9]">{item.payload?.caption || item.payload?.script || item.brief}</p>{item.scheduled_at?<div className="mt-2 text-xs text-[#d6f17c]">Scheduled: {new Date(item.scheduled_at).toLocaleString()}</div>:null}{item.last_error?<div className="mt-2 text-xs text-amber-200">{item.last_error}</div>:null}{item.platform_url?<a className="mt-2 inline-flex items-center gap-1 text-xs text-[#d6f17c]" href={item.platform_url} target="_blank" rel="noreferrer">Open published post <ExternalLink size={12}/></a>:null}</div></div>
                <div className="mt-4 flex flex-wrap items-center gap-2"><button className="btn-quiet flex items-center gap-2 text-xs" onClick={()=>copyText(item.payload?.caption || item.payload?.script || "")}><Copy size={13}/>Copy text</button>{item.status!=="sent"?<button className="btn-primary flex items-center gap-2 !px-3 !py-2 text-xs" onClick={()=>publish(item.id)}><Send size={13}/>Publish now</button>:null}</div>
                {item.status==="draft"||item.status==="waiting_for_connection"||item.status==="awaiting_confirmation"?<div className="mt-3 flex flex-wrap items-center gap-2"><input className="field max-w-[250px] !py-2 text-xs" type="datetime-local" value={scheduleAt} onChange={e=>setScheduleAt(e.target.value)}/><button className="btn-quiet flex items-center gap-2 !px-3 !py-2 text-xs" onClick={()=>schedule(item.id)}><CalendarClock size={13}/>Schedule</button></div>:null}
              </div>):<div className="p-12 text-center"><div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#d6f17c]/10 text-[#d6f17c]"><Send size={20}/></div><h3 className="mt-4 font-bold">Nothing in your queue yet</h3><p className="mt-1 text-sm text-[#8d9485]">Create your first post and it will show up here.</p><button className="btn-primary mt-4" onClick={()=>setSection("create")}>Create content</button></div>}</div>
            </div>
            <div className="panel p-5"><div className="flex items-start gap-3"><div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#d6f17c]/10 text-[#d6f17c]"><Globe2 size={18}/></div><div><h3 className="font-bold">How auto-publishing works</h3><p className="mt-2 max-w-3xl text-sm leading-6 text-[#9da494]">Each social network has its own API, account permissions and media requirements. ARTSTUDIO sends your scheduled content to your publishing bridge. The bridge must confirm the platform post ID or public URL before this screen marks the post as sent. This avoids false success messages.</p></div></div></div>
          </div>}

          {result && section==="create"?<div className="panel mt-6 p-5 md:p-7">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><div className="eyebrow mb-2">YOUR CONTENT IS READY</div><h2 className="display-font text-2xl font-extrabold">{result.payload?.title || "New content draft"}</h2><p className="mt-1 text-xs text-[#858c7d]">{result.platform} · {result.format} · {result.model || ""}</p></div><Status value="draft"/></div>
            {result.payload?.hook?<div className="mt-5 rounded-xl border border-[#d6f17c]/25 bg-[#d6f17c]/5 p-4"><div className="eyebrow mb-2 text-[#d6f17c]">THE HOOK</div><p className="text-lg font-bold">{result.payload.hook}</p></div>:null}
            {result.payload?.caption?<div className="mt-5"><div className="eyebrow mb-2">CAPTION</div><p className="whitespace-pre-wrap text-sm leading-7 text-[#d9ddd2]">{result.payload.caption}</p></div>:null}
            {result.payload?.script?<div className="mt-5"><div className="eyebrow mb-2">SCRIPT</div><p className="whitespace-pre-wrap text-sm leading-7 text-[#d9ddd2]">{result.payload.script}</p></div>:null}
            {result.payload?.slides?.length?<div className="mt-5"><div className="eyebrow mb-3">CAROUSEL SLIDES</div><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{result.payload.slides.map((slide,i)=><div key={i} className="rounded-xl border border-[#363a30] bg-[#13150f] p-4"><div className="eyebrow">SLIDE {i+1}</div><div className="mt-3 font-bold">{slide.heading}</div><p className="mt-2 text-sm leading-6 text-[#9fa696]">{slide.body}</p></div>)}</div></div>:null}
            {result.payload?.visualDirection?<div className="mt-5"><div className="eyebrow mb-2">VISUAL DIRECTION</div><p className="text-sm leading-6 text-[#bfc6b5]">{result.payload.visualDirection}</p></div>:null}
            {result.payload?.hashtags?.length?<div className="mt-5 flex flex-wrap gap-2">{result.payload.hashtags.map(tag=><span key={tag} className="rounded-full bg-[#272b22] px-3 py-1 text-xs text-[#d6f17c]">{tag.startsWith("#")?tag:"#"+tag}</span>)}</div>:null}
            {result.payload?.cta?<div className="mt-4 text-sm font-bold text-[#d6f17c]">{result.payload.cta}</div>:null}
            <div className="mt-6 flex flex-wrap gap-2 border-t border-[#30332b] pt-5"><button className="btn-quiet flex items-center gap-2" onClick={()=>copyText([result.payload?.caption,result.payload?.script,(result.payload?.hashtags||[]).join(" ")].filter(Boolean).join("\\n\\n"))}><Copy size={14}/>Copy content</button><button className="btn-primary flex items-center gap-2" onClick={()=>publish(result.id)}><Send size={14}/>Publish now</button><button className="btn-quiet flex items-center gap-2" onClick={()=>setSection("publishing")}>Open queue <ArrowUpRight size={14}/></button></div>
          </div>:null}
          <footer className="mt-12 flex flex-wrap items-center justify-between gap-3 border-t border-[#30332b] pt-5 text-xs text-[#777e70]"><span>ARTSTUDIO · Make your brand easier to show up.</span><a href="https://www.instagram.com/amormagics/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 hover:text-[#d6f17c]"><Instagram size={14}/> @amormagics <ArrowUpRight size={12}/></a></footer>
        </div>
      </main>
    </div>
  </div>;
}
