import { createSupabaseServerClient } from "./_lib/supabase-server.js";
import { randomUUID } from "node:crypto";

function todayInMadagascar() {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Indian/Antananarivo", year:"numeric", month:"2-digit", day:"2-digit" }).formatToParts(new Date());
  const v = Object.fromEntries(p.map(x => [x.type, x.value]));
  return `${v.year}-${v.month}-${v.day}`;
}
function decodeFile(file, label, required = false) {
  if (!file && !required) return null;
  if (!file || !file.filename || !file.base64) throw new Error(label + " manquant.");
  const ext = String(file.filename).toLowerCase().split(".").pop();
  if (!["pdf","docx"].includes(ext)) throw new Error(label + " : format PDF ou DOCX uniquement.");
  const buffer = Buffer.from(file.base64, "base64");
  if (!buffer.length || buffer.length > 2 * 1024 * 1024) throw new Error(label + " : 2 Mo maximum.");
  return { buffer, filename: String(file.filename).replace(/[^a-zA-Z0-9._-]/g, "_").slice(-100), mime: file.mimeType || "application/octet-stream" };
}
async function getUser(req, supabase) {
  const h = req.headers.authorization || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  if (!token) return null;
  const { data, error } = await supabase.auth.getUser(token);
  return error ? null : data.user;
}
export default async function handler(req,res) {
  res.setHeader("Cache-Control","no-store");
  res.setHeader("X-Content-Type-Options","nosniff");
  if (!["GET","POST"].includes(req.method)) { res.setHeader("Allow","GET, POST"); return res.status(405).json({error:"Méthode non autorisée."}); }
  const supabase = createSupabaseServerClient();
  try {
    const user = await getUser(req,supabase);
    if (!user) return res.status(401).json({error:"Connectez-vous à votre espace candidat."});
    if (req.method === "GET") {
      const { data, error } = await supabase.from("acm_candidates")
        .select("id,full_name,desired_position,status,created_at,acm_job_offers(title,company,location,deadline)")
        .eq("auth_user_id", user.id).order("created_at", { ascending: false });
      if (error) throw error;
      return res.status(200).json({ success: true, applications: data || [] });
    }
    const b = req.body || {};
    const offerId = String(b.offerId || "");
    if (!offerId) return res.status(400).json({error:"Offre non identifiée."});
    const {data:offer,error:offerError} = await supabase.from("acm_job_offers")
      .select("id,title,company,recruiter_id,deadline,is_active,approval_status,is_fictional")
      .eq("id",offerId).eq("is_active",true).eq("approval_status","approved").eq("is_fictional",false).maybeSingle();
    if (offerError) throw offerError;
    if (!offer) return res.status(404).json({error:"Cette offre n’est plus disponible."});
    if (offer.deadline && offer.deadline < todayInMadagascar()) return res.status(410).json({error:"La date limite de candidature est dépassée."});
    const {data:existing,error:existingError} = await supabase.from("acm_candidates").select("id").eq("auth_user_id",user.id).eq("offer_id",offerId).maybeSingle();
    if (existingError) throw existingError;
    if (existing) return res.status(409).json({error:"Vous avez déjà envoyé une candidature pour cette offre."});
    const cv = decodeFile(b.cv,"CV",true);
    const lm = decodeFile(b.letter,"Lettre de motivation",false);
    const aiAnalysis = b.aiAnalysis;
    const extractedText = String(b.extractedText || "").trim().slice(0,18000);
    if (!aiAnalysis || aiAnalysis.human_decision_required !== true || !extractedText || typeof aiAnalysis.summary !== "string") {
      return res.status(422).json({error:"L’analyse IA du CV est obligatoire avant l’enregistrement. Aucun dossier n’a été sauvegardé."});
    }
    const id = randomUUID();
    const docs = [];
    const uploaded = [];
    const upload = async (file,type) => {
      if (!file) return;
      const path = `candidates/${id}/${type}-${file.filename}`;
      const {error} = await supabase.storage.from("candidate-documents").upload(path,file.buffer,{contentType:file.mime,upsert:false});
      if (error) throw error;
      uploaded.push(path);
      docs.push({candidate_id:id,original_filename:file.filename,storage_path:path,mime_type:file.mime,file_size:file.buffer.length,document_type:type});
    };
    try {
      await upload(cv,"CV"); await upload(lm,"LM");
      const {data:candidate,error:candidateError} = await supabase.from("acm_candidates").insert({
        id, auth_user_id:user.id, offer_id:offer.id, recruiter_id:offer.recruiter_id || null,
        full_name:String(b.fullName || "").trim(), email:user.email || null,
        phone:String(b.phone || "").trim() || null, desired_position:offer.title,
        notes:String(b.message || "").trim().slice(0,3000) || null, extracted_text:extractedText,
        ai_analysis:aiAnalysis, status:"À vérifier"
      }).select("id,full_name,desired_position,created_at").single();
      if (candidateError) throw candidateError;
      const {error:docError}=await supabase.from("acm_candidate_documents").insert(docs);
      if (docError) { await supabase.from("acm_candidates").delete().eq("id",id); throw docError; }
      return res.status(201).json({success:true,message:"Votre candidature a bien été transmise à Asa & Carrière Madagascar.",candidate});
    } catch (e) {
      if (uploaded.length) await supabase.storage.from("candidate-documents").remove(uploaded);
      throw e;
    }
  } catch(e) {
    console.error("ACM candidate application:",e);
    const m=e?.message||"";
    if (/manquant|format|2 Mo/.test(m)) return res.status(400).json({error:m});
    return res.status(500).json({error:"Impossible d’enregistrer votre candidature pour le moment. Réessayez plus tard."});
  }
}