import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { PostgresTenantMembershipAuthorizer, PostgresCredentialWriterUnitOfWork, PostgresTenantCredentialVault, PostgresTenantUnitOfWork, createPostgresTenantRepositoryFactory } from "../../../../../../packages/ai-business-director-postgres/src";
import { GigaChatModelProvider } from "../../../../../../packages/ai-business-director-model-gateway/src/gigachat-provider";
import { OpenAICompatibleModelProvider } from "../../../../../../packages/ai-business-director-model-gateway/src/openai-compatible-provider";
import { getBusinessDirectorOwnerIdentity } from "@/lib/business-director/owner-identity";
import { getBusinessDirectorRuntimePool, getBusinessDirectorCredentialWriterPool } from "@/lib/business-director/database";

export const runtime="nodejs";
export const dynamic="force-dynamic";
const noStore={"Cache-Control":"no-store"};
export async function GET(request:NextRequest){
  const owner=getBusinessDirectorOwnerIdentity(request);
  if(!owner)return NextResponse.json({error:"UNAUTHORIZED"},{status:401,headers:noStore});
  if(request.headers.get("origin") && request.headers.get("origin")!==request.nextUrl.origin)return NextResponse.json({error:"REQUEST_ORIGIN_REJECTED"},{status:403,headers:noStore});
  const provider=request.nextUrl.searchParams.get("provider");
  const requestedScope=request.nextUrl.searchParams.get("scope");
  const scope=requestedScope==="GIGACHAT_API_B2B"||requestedScope==="GIGACHAT_API_CORP"?requestedScope:"GIGACHAT_API_PERS";
  if(provider!=="gigachat"&&provider!=="proxyapi")return NextResponse.json({error:"UNSUPPORTED_PROVIDER"},{status:422,headers:noStore});
  const correlationId=request.headers.get("x-correlation-id")?.slice(0,120)||randomUUID();
  try{
    const runtimePool=getBusinessDirectorRuntimePool();
    const membership=new PostgresTenantMembershipAuthorizer(runtimePool,owner.subject);
    const context=await membership.resolveContext(correlationId);
    const readUow=new PostgresTenantUnitOfWork(runtimePool,membership,createPostgresTenantRepositoryFactory());
    const integration=await readUow.run(context,async repos=>{
      const matches=(await repos.integrations.list(context)).filter(item=>item.provider===provider&&item.status==="connected"&&item.capabilities.some(cap=>cap.key==="model.generate"));
      if(matches.length!==1)throw new Error("INTEGRATION_NOT_CONNECTED");
      return matches[0];
    });
    const keyId=process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY_ID?.trim()||"";
    const keyBase64=process.env.AI_BD_CREDENTIAL_ENCRYPTION_KEY?.trim()||"";
    if(!/^[A-Za-z0-9._-]{1,64}$/.test(keyId)||Buffer.from(keyBase64,"base64").length!==32)throw new Error("CREDENTIAL_VAULT_NOT_CONFIGURED");
    const writerPool=getBusinessDirectorCredentialWriterPool();
    const writerMembership=new PostgresTenantMembershipAuthorizer(writerPool,owner.subject);
    const vault=new PostgresTenantCredentialVault(new PostgresCredentialWriterUnitOfWork(writerPool,writerMembership),context,{keyId,keyBase64});
    const models=await vault.withApiKey({tenantId:context.tenantId,integrationId:integration.id,provider,callback:async apiKey=>{
      const signal=AbortSignal.timeout(15000);
      if(provider==="gigachat"){
        const adapter=new GigaChatModelProvider({id:provider,endpoint:"https://api.giga.chat/v1",allowedHosts:["api.giga.chat"],clientCredentials:apiKey,scope,models:["catalog-check"],currency:"RUB",estimateCostMinor:()=>0});
        return (await adapter.verifyConnection(signal)).modelIds;
      }
      const adapter=new OpenAICompatibleModelProvider({id:provider,endpoint:"https://api.proxyapi.ru/openai/v1",allowedHosts:["api.proxyapi.ru"],apiKey,models:["catalog-check"],currency:"RUB",estimateCostMinor:()=>0});
      return (await adapter.verifyConnection(signal)).modelIds;
    }});
    return NextResponse.json({provider,models:models.slice(0,100),checkedAt:new Date().toISOString()},{headers:noStore});
  }catch(error){
    const message=error instanceof Error?error.message:"";
    const status=message==="BUSINESS_DIRECTOR_ACTIVE_OWNER_MEMBERSHIP_REQUIRED"?403:message==="BUSINESS_DIRECTOR_TENANT_SELECTION_REQUIRED"?409:message==="INTEGRATION_NOT_CONNECTED"?409:502;
    const code=message==="INTEGRATION_NOT_CONNECTED"?"INTEGRATION_NOT_CONNECTED":message==="CREDENTIALS_NOT_AVAILABLE"?"CREDENTIALS_NOT_AVAILABLE":message==="CREDENTIAL_VAULT_NOT_CONFIGURED"?"CREDENTIAL_VAULT_NOT_CONFIGURED":"MODEL_CATALOG_CHECK_FAILED";
    return NextResponse.json({error:code},{status,headers:noStore});
  }
}
