/* The native client recognizes fixed ability IDs. Keep its other switch rules
   while resolving edited Magnet Pull identities/types through this registry. */
PUBLIC const volatile u32 AbilityClientApi[5]={0};
PUBLIC const volatile u8 AbilityClientTrapTypes[256]={0};
#define CLIENT(i,t) ((t)(uintptr_t)AbilityClientApi[i])
#ifdef ABILITY_SHADOW_TAG
/* 1 marks a replacement of stock Shadow Tag, 2 marks a Shadow Tag effect. */
PUBLIC const volatile u8 AbilityClientShadowTagSlots[256]={0};
static u32 clientShadowTagEnabled(u32 id,u8 foe,u8 switching){
 if(id>=256||AbilityClientShadowTagSlots[id]!=2)return 0;
 const volatile u8*r=record(id);
 void*mon=MON(clientFlow,foe);
 if(!r||!mon||!STAT(mon,13))return 0;
 const volatile u8*e=effects(r);
 for(u32 i=0;i<r[0];++i,e+=16)
  if(e[0]==128&&e[12]==23&&EFFECT_ENABLED(r,e,clientFlow,mon,foe,0x0c,switching))return 1;
 return 0;
}
#endif
PUBLIC u32 AbilityClientTrapped(void*client,void*mon,u8*trapper,u16*ability){
 if(!clientFlow)return CLIENT(0,u32(*)(void*,void*,u8*,u16*))(client,mon,trapper,ability);
 void**context=(void**)client;u32 owner=FN(15,u32(*)(void*))(mon);
 u32 pos=CLIENT(1,u32(*)(void*,void*,u32))(context[0],context[1],owner);
#ifdef ABILITY_SHADOW_TAG
 /* Match the native party menu's opposing positions, including adjacency. */
 u16 positions=(u16)(0x100|pos);
#else
 u16 positions=(u16)(0x200|pos);
#endif
 u8 ids[6];u32 count=CLIENT(2,u32(*)(void*,void*,u16,u8*))(context[0],context[1],positions,ids);
 if(count>6)return CLIENT(0,u32(*)(void*,void*,u8*,u16*))(client,mon,trapper,ability);
 void*foes[6];u16 original[6];u16 effective[6];
#ifdef ABILITY_SHADOW_TAG
 u16 shadowTags[6];
#endif
 for(u32 n=0;n<count;++n){
  foes[n]=CLIENT(3,void*(*)(void*,u32))(context[1],ids[n]);
#ifdef ABILITY_SHADOW_TAG
  shadowTags[n]=0;
#endif
  if(!foes[n]){original[n]=0;effective[n]=0;continue;}
  u16*slot=(u16*)((u8*)foes[n]+0x13c);
  original[n]=*slot;effective[n]=(u16)STAT(foes[n],17);
#ifdef ABILITY_SHADOW_TAG
  /* Let stock code resolve adjacency, Shadow Tag's mirror immunity, and
     other switch rules. Only expose the authored effect if its checks pass. */
  if(clientShadowTagEnabled(effective[n],ids[n],owner)){
   shadowTags[n]=effective[n];*slot=23;continue;
  }
  if(original[n]==23&&AbilityClientShadowTagSlots[23])*slot=0;
#endif
  /* Suppress the stock Steel-only identity check for edited ID 42. */
  if(original[n]<256&&AbilityClientTrapTypes[original[n]])*slot=0;
 }
 u32 result=CLIENT(0,u32(*)(void*,void*,u8*,u16*))(client,mon,trapper,ability);
 for(u32 n=0;n<count;++n)if(foes[n])*(u16*)((u8*)foes[n]+0x13c)=original[n];
#ifdef ABILITY_SHADOW_TAG
 if(!result&&trapper&&ability&&*ability==23){
  for(u32 n=0;n<count;++n)if(ids[n]==*trapper&&shadowTags[n]){*ability=shadowTags[n];break;}
 }
#endif
 if(result!=4)return result;
 for(u32 n=0;n<count;++n){
  u32 id=effective[n];if(id>=256||!AbilityClientTrapTypes[id])continue;
  const volatile u8*r=record(id);void*serverMon=MON(clientFlow,ids[n]);
  if(!r||!serverMon||!STAT(serverMon,13))continue;
#ifdef ABILITY_EFFECT_CONDITIONS
  const volatile u8*e=effects(r);u32 enabled=0;
  for(u32 k=0;k<r[0];++k,e+=16)if(e[0]==128&&e[12]==42&&EFFECT_ENABLED(r,e,clientFlow,serverMon,ids[n],0,owner)){enabled=1;break;}
  if(!enabled)continue;
#else
  if(!active(r,clientFlow,serverMon,ids[n]))continue;
#endif
  if(CLIENT(4,u32(*)(void*,u32))(mon,AbilityClientTrapTypes[id]-1)){
   if(trapper){*trapper=ids[n];}
   if(ability){*ability=(u16)id;}
   return 0;
  }
 }
 return result;
}
#undef CLIENT
