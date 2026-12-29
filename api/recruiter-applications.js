import { createSupabaseServerClient } from "./_lib/supabase-server.js";
import { recruiterAccessState } from "./_lib/recruiter-access.js";
export default async function handler(req,res) {
  res.setHeader("Cache-Control","no-store");
  if (req.method!=="GET") { res.setHeader("Allow","GET"); return res.status(405).json({error:"Méthode non autorisée."}); }
  try {
    const supabase=createSupabaseServerClient();
    const h=req.headers.authorization||"", token=h.startsWith("Bearer ")?h.slice(7):"";
    if (!token) return res.status(401).json({error:"Connexion requise."});
    const {data:auth,error:authError}=await supabase.auth.getUser(token);
    if (authError||!auth.user) return res.status(401).json({error:"Session invalide."});
    const {data:recruiter,error:rError}=await supabase.from("acm_recruiters").select("id,status").eq("auth_user_id",auth.user.id).maybeSingle();
    if (rError) throw rError;
    if (!recruiter||recruiter.status!=="approved") return res.status(403).json({error:"Espace recruteur non autorisé."});
    const access = await recruiterAccessState(supabase, recruiter.id);
    if (!access.active) return res.status(403).json({error:"Votre clé recruteur est désactivée : toutes vos offres sont terminées ou expirées. Contactez ACM pour demander sa réactivation."});
    const {data,error}=await supabase.from("acm_candidates")
      .select("id,full_name,email,phone,desired_position,notes,status,created_at,offer_id,acm_job_offers(title,company),acm_candidate_documents(id,original_filename,storage_path,mime_type,file_size,document_type)")
      .eq("recruiter_id",recruiter.id).order("created_at",{ascending:false});
    if (error) throw error;
    const candidates=data||[];
    for (const c of candidates) for (const d of (c.acm_candidate_documents||[])) {
      const {data:signed,error:signedError}=await supabase.storage.from("candidate-documents").createSignedUrl(d.storage_path,300);
      d.download_url=signedError?null:signed.signedUrl;
    }
    return res.status(200).json({success:true,candidates});
  } catch(e) {
    console.error("ACM recruiter applications:",e);
    return res.status(500).json({error:"Impossible de charger les candidatures."});
  }
}