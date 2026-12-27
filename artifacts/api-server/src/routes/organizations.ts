import { Router } from "express";
import { and, asc, eq } from "drizzle-orm";
import { db, organizationsTable, organizationMembershipsTable, organizationBranchesTable, organizationJurisdictionsTable, usersTable } from "@workspace/db";
import { requireAuth, requireAdmin } from "../middlewares/auth.middleware";

const router = Router();
const roles = ["admin", "manager", "finance", "support", "agent", "member"] as const;
const isCubaConfig = (v: any) => v?.countryCode === "CU" && v?.currency === "CUP" && v?.timezone === "America/Havana" && v?.locale === "es-CU";
async function member(orgId:number,userId:number) {
  const [m] = await db.select().from(organizationMembershipsTable).where(and(
    eq(organizationMembershipsTable.organizationId,orgId),eq(organizationMembershipsTable.userId,userId),eq(organizationMembershipsTable.status,"active")
  )).limit(1);
  return m;
}
router.get("/mine",requireAuth,async(req,res)=>{
  const rows=await db.select({membershipId:organizationMembershipsTable.id,role:organizationMembershipsTable.role,organization:organizationsTable})
    .from(organizationMembershipsTable).innerJoin(organizationsTable,eq(organizationsTable.id,organizationMembershipsTable.organizationId))
    .where(and(eq(organizationMembershipsTable.userId,req.userId!),eq(organizationMembershipsTable.status,"active"),eq(organizationsTable.status,"active")))
    .orderBy(asc(organizationsTable.name));
  res.json({data:rows});
});
router.post("/",requireAuth,async(req,res)=>{
  const name=typeof req.body?.name==="string"?req.body.name.trim():"";
  if(name.length<2||name.length>100||!isCubaConfig(req.body)) return res.status(400).json({error:"BetPro opera actualmente solo en Cuba: CU/CUP/America/Havana/es-CU"});
  const slugBase=name.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,42);
  if(!slugBase) return res.status(400).json({error:"Nombre de organización no válido"});
  try {
    const org=await db.transaction(async tx=>{
      const [o]=await tx.insert(organizationsTable).values({name,slug:slugBase+"-"+Date.now().toString(36),legalName:typeof req.body.legalName==="string"?req.body.legalName.slice(0,150):null,countryCode:"CU",defaultCurrency:"CUP",timezone:"America/Havana",locale:"es-CU",demoOnly:true,realMoneyEnabled:false}).returning();
      await tx.insert(organizationMembershipsTable).values({organizationId:o.id,userId:req.userId!,role:"owner",status:"active"});
      await tx.insert(organizationBranchesTable).values({organizationId:o.id,name:"Sede principal",code:"MAIN",countryCode:"CU",currency:"CUP",timezone:"America/Havana",locale:"es-CU"});
      await tx.insert(organizationJurisdictionsTable).values({organizationId:o.id,countryCode:"CU",currency:"CUP",timezone:"America/Havana",launchEnabled:false,demoOnly:true});
      return o;
    });
    return res.status(201).json({organization:org,role:"owner"});
  } catch(e){req.log.error(e);return res.status(500).json({error:"No se pudo crear la organización"});}
});
router.get("/:organizationId",requireAuth,async(req,res)=>{
  const id=Number(req.params.organizationId); if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"ID no válido"});
  const m=await member(id,req.userId!); if(!m)return res.status(404).json({error:"Organización no encontrada"});
  const [organization]=await db.select().from(organizationsTable).where(eq(organizationsTable.id,id)).limit(1);
  const branches=await db.select().from(organizationBranchesTable).where(eq(organizationBranchesTable.organizationId,id));
  const jurisdictions=await db.select().from(organizationJurisdictionsTable).where(eq(organizationJurisdictionsTable.organizationId,id));
  const members=await db.select({id:organizationMembershipsTable.id,userId:organizationMembershipsTable.userId,email:usersTable.email,name:usersTable.name,role:organizationMembershipsTable.role,status:organizationMembershipsTable.status})
    .from(organizationMembershipsTable).leftJoin(usersTable,eq(usersTable.id,organizationMembershipsTable.userId)).where(eq(organizationMembershipsTable.organizationId,id));
  return res.json({organization,role:m.role,branches,jurisdictions,members});
});
router.post("/:organizationId/members",requireAuth,async(req,res)=>{
  const id=Number(req.params.organizationId); if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({error:"ID no válido"});
  const actor=await member(id,req.userId!); if(!actor||!["owner","admin"].includes(actor.role))return res.status(403).json({error:"Acceso denegado"});
  const email=typeof req.body?.email==="string"?req.body.email.trim().toLowerCase():""; const role=req.body?.role;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!roles.includes(role))return res.status(400).json({error:"Email o rol no válido"});
  const [u]=await db.select({id:usersTable.id}).from(usersTable).where(eq(usersTable.email,email)).limit(1);
  if(!u)return res.status(404).json({error:"El usuario debe registrarse antes de ser añadido"});
  try{const [m]=await db.insert(organizationMembershipsTable).values({organizationId:id,userId:u.id,role,status:"active",invitedBy:req.userId!}).returning();return res.status(201).json({membership:m});}
  catch(e){return res.status(409).json({error:"El usuario ya pertenece a esta organización"});}
});
router.patch("/:organizationId/members/:membershipId",requireAuth,async(req,res)=>{
  const id=Number(req.params.organizationId),mid=Number(req.params.membershipId); const actor=await member(id,req.userId!);
  if(!actor||!["owner","admin"].includes(actor.role))return res.status(403).json({error:"Acceso denegado"});
  const role=req.body?.role;if(!roles.includes(role))return res.status(400).json({error:"Rol no válido"});
  const [target]=await db.select().from(organizationMembershipsTable).where(and(eq(organizationMembershipsTable.id,mid),eq(organizationMembershipsTable.organizationId,id))).limit(1);
  if(!target)return res.status(404).json({error:"Miembro no encontrado"});
  if(target.role==="owner"||role==="owner"||(actor.role==="admin"&&target.role==="admin"))return res.status(403).json({error:"No se permite modificar este propietario/administrador"});
  const [updated]=await db.update(organizationMembershipsTable).set({role,updatedAt:new Date()}).where(eq(organizationMembershipsTable.id,mid)).returning();return res.json({membership:updated});
});
router.delete("/:organizationId/members/:membershipId",requireAuth,async(req,res)=>{
  const id=Number(req.params.organizationId),mid=Number(req.params.membershipId),actor=await member(id,req.userId!);
  if(!actor)return res.status(404).json({error:"Organización no encontrada"});
  const [target]=await db.select().from(organizationMembershipsTable).where(and(eq(organizationMembershipsTable.id,mid),eq(organizationMembershipsTable.organizationId,id))).limit(1);
  if(!target)return res.status(404).json({error:"Miembro no encontrado"});
  if(target.role==="owner")return res.status(409).json({error:"Transfiere la propiedad antes de retirar al propietario"});
  if(target.userId!==req.userId&&!["owner","admin"].includes(actor.role))return res.status(403).json({error:"Acceso denegado"});
  await db.delete(organizationMembershipsTable).where(eq(organizationMembershipsTable.id,mid));return res.json({success:true});
});
router.post("/:organizationId/jurisdiction-review",requireAdmin,async(req,res)=>{
  const id=Number(req.params.organizationId);const status=req.body?.reviewStatus;
  if(!Number.isSafeInteger(id)||id<1||!["under_review","approved","rejected"].includes(status))return res.status(400).json({error:"Revisión no válida"});
  const [j]=await db.update(organizationJurisdictionsTable).set({reviewStatus:status,licenseReference:typeof req.body.licenseReference==="string"?req.body.licenseReference.slice(0,160):null,reviewedAt:new Date(),reviewedBy:req.userId!,launchEnabled:false,demoOnly:true,updatedAt:new Date()}).where(and(eq(organizationJurisdictionsTable.organizationId,id),eq(organizationJurisdictionsTable.countryCode,"CU"))).returning();
  if(!j)return res.status(404).json({error:"Configuración de Cuba no encontrada"});return res.json({jurisdiction:j,launchEnabled:false,demoOnly:true});
});
export default router;
