using u8=unsigned char;using u16=unsigned short;using u32=unsigned int;using s16=short;
#include "adapter.h"
template<class T>T& at(void* p,u32 n){return *reinterpret_cast<T*>(static_cast<u8*>(p)+n);}
#if defined(GAME_B) || defined(GAME_W)
template<class F>F api(u32 a){return reinterpret_cast<F>(nativeEntry(a));}
template<class F>F ov(u32 a){return reinterpret_cast<F>(overlayEntry(a));}
#else
template<class F>F api(u32 a){return reinterpret_cast<F>(nativeAddress(a)|1);}
template<class F>F ov(u32 a){return reinterpret_cast<F>(overlayAddress(a)|1);}
#endif
constexpr u32 INVALID=0xffffffff;
struct Session {u32 magic;void* work;void* unit;void* actors[8];u32 chars[8],palette,animation;void* art[8];void* task;u8 held,edge,hp,slot,candy,visible,pressed,error;u16 repeat;u8 dirty,nativePrompt;u16 oldItem;u32 oldMode;void* request;u16 frame[92];u8 frameSaved,frameHidden,hasCandy,nav,navItem,reserved,border,confirm;void* confirmText;u16 colors[48];void* restoreActor;void* restoreArt;u32 restoreChar;u32 sectionFlags[5];u16 mask;u8 visibleCount,layoutReady,layoutChanged;
#if !defined(GAME_B) && !defined(GAME_W)
 u16 candyItem;
#endif
} session;
static_assert(__builtin_offsetof(Session,hp)==122);
static_assert(__builtin_offsetof(Session,hasCandy)==330);
static_assert(__builtin_offsetof(Session,confirmText)==336);
static_assert(__builtin_offsetof(Session,colors)==340);
static_assert(__builtin_offsetof(Session,restoreActor)==436);
static_assert(__builtin_offsetof(Session,sectionFlags)==448);
static_assert(__builtin_offsetof(Session,mask)==468);
constexpr u32 BUTTONS=9,RESTORE=8;
u16 candyItemId(){
#if defined(BOUNDLESS_BLACK)
 return 50;
#elif defined(GAME_B) || defined(GAME_W)
 return 622;
#else
 return session.candyItem;
#endif
}
void*& actor(u32 i){return i==RESTORE?session.restoreActor:session.actors[i];}
void*& art(u32 i){return i==RESTORE?session.restoreArt:session.art[i];}
u32& character(u32 i){return i==RESTORE?session.restoreChar:session.chars[i];}
u32 order(u32 i){return i==0?0:i==RESTORE?1:i+1;}
u32 button(u32 position){return position==0?0:position==1?RESTORE:position-1;}
bool available(u32 i){return i<BUTTONS&&(session.mask&(1<<i));}
u32 centerX(u32 i){u32 n=0;for(u32 p=0;p<order(i);p++)if(available(button(p)))n++;return 13+20*n;}
void navBorder(bool on);
void confirmClose(void* w,bool accept);
#if defined(PARTY_SPLIT_UI) || defined(PARTY_SPLIT_FIELD)
#define evolutionOwner PokewebPartyEvolutionOwner
#define flagRequest PokewebPartyFlagRequest
#define flagWork PokewebPartyFlagWork
#ifdef PARTY_SPLIT_UI
#define PARTY_SHARED extern __attribute__((visibility("default")))
#else
#define PARTY_SHARED __attribute__((visibility("default")))
#endif
extern "C" {
PARTY_SHARED void* evolutionOwner;
PARTY_SHARED void* flagRequest;
PARTY_SHARED void* flagWork;
}
#else
void* evolutionOwner;
void* flagRequest;
void* flagWork;
#endif
#if defined(GAME_B) || defined(GAME_W)
// A medicine action may outlive the Party work through Summary or Evolution.
// Keep its native item until the field callback has copied the request, then
// follow the same owner into the next request. Never retain freed Party work.
void* medicineOwner;
u32 medicineStage,medicineMode;
u16 medicineItem;
#endif
#ifdef BOUNDLESS_BLACK
// Summary frees the original Party request. Follow its field owner until
// the native move-learning request returns, preserving the original item.
struct CandyMoveReturn {
 void* request;
 void* field;
 u32 oldMode;
 u16 oldItem;
} candyMoveReturn;
constexpr u32 LearnMoveResult=5, EvolutionResult=9, SummaryApp=7, ResumeCandyMode=8;
#endif
void* fallbackWork;
void clear(void* p,u32 n){for(u32 i=0;i<n;i++)at<u8>(p,i)=0;}
void* request(void* w){return at<void*>(w,Profile::Request);}
bool eligible(void* w){return w&&at<u32>(request(w),Profile::Mode)==0;}
bool ownsCandy([[maybe_unused]] void* w){
#ifdef BOUNDLESS_BLACK
 return true;
#else
 void* bag=at<void*>(request(w),4);return bag&&api<u32(*)(void*,u32,u32,u32)>(0x2008474)(bag,candyItemId(),1,at<u16>(w,0));
#endif
}
u32 get(void* p,u32 f){return api<u32(*)(void*,u32,void*)>(0x201cd24)(p,f,nullptr);}
void* selected(void* w,u32 slot){void* p=at<void*>(request(w),0);if(slot>=6||slot>=api<u32(*)(void*)>(0x201fe24)(p))return nullptr;void* mon=api<void*(*)(void*,u32)>(0x201ff34)(p,slot);return get(mon,76)?nullptr:mon;}
void hideCancel(void* w){for(u32 offset=Profile::CancelFirst;offset<=Profile::CancelLast;offset+=4){void* actor=at<void*>(w,offset);if(actor)api<void(*)(void*,u32)>(0x204c150)(actor,0);}}
void sound(){api<void(*)(u32)>(0x2006254)(Profile::DecideSound);}
void moveSound(){api<void(*)(u32)>(0x2006254)(Profile::MoveSound);}
#ifdef BOUNDLESS_BLACK
// The native close routine owns the bitmap and print queue. A closed message
// keeps its old bitmap pointer, so use its state to decide whether to reopen.
constexpr u32 PromptClosed=4;
void closePartyPrompt(void* w,void* p){
 if(p&&at<u32>(p,0)!=PromptClosed)ov<void(*)(void*,void*)>(0x219f83c)(w,p);
}
void openPartyPrompt(void* w,void* p){
 if(at<u32>(p,0)==PromptClosed)ov<void(*)(void*,void*,u32)>(0x219f7ac)(w,p,0);
}
#else
void promptHidden(void* w,bool hide){
 if(session.work!=w||hide==bool(session.frameHidden))return;
 void* prompt=at<void*>(w,Profile::Prompt);if(!prompt)return;
 void* window=at<void*>(prompt,4);if(!window)return;
 // This verified 256px BG0 map owns the prompt's 23x4 tile rectangle.
 // Edit its native RAM buffer and queue its normal VBlank screen upload.
 if(at<u8>(window,2)!=0||at<u8>(window,3)!=1||at<u8>(window,4)!=21||at<u8>(window,7)!=21||at<u8>(window,8)!=2)return;
 u16* map=api<u16*(*)(u32)>(0x2045840)(0);if(!map)return;
 for(u32 y=0;y<4;y++)for(u32 x=0;x<23;x++){
  u32 index=y*23+x,offset=(20+y)*32+x;
  if(hide){if(!session.frameSaved)session.frame[index]=map[offset];map[offset]=0;}
  else if(session.frameSaved)map[offset]=session.frame[index];
 }
 session.frameSaved=1;session.frameHidden=hide;api<void(*)(u32)>(0x2045ba8)(0);
}
#endif
void blank(void* w,void* prompt){if(!prompt||!at<void*>(prompt,4))return;api<void(*)(void*)>(0x2021c70)(at<void*>(prompt,40));at<u32>(prompt,36)=0;ov<void(*)(void*,void*)>(0x219fac4)(w,prompt);if(session.work==w){session.frameHidden=0;session.nativePrompt=0;}}
void restoreCandy(){if(!session.candy||!session.request)return;at<u32>(session.request,Profile::Mode)=session.oldMode;at<u16>(session.request,Profile::Item)=session.oldItem;session.candy=0;}
void dispose(){
#ifdef BOUNDLESS_BLACK
 if(session.confirmText){
  if(session.work)closePartyPrompt(session.work,at<void*>(session.work,Profile::Prompt));
  api<void(*)(void*)>(0x2048590)(session.confirmText);
 }
#else
 if(session.confirmText){if(session.work)api<void(*)(void*)>(0x2021c70)(at<void*>(at<void*>(session.work,Profile::Prompt),40));api<void(*)(void*)>(0x2048590)(session.confirmText);session.confirmText=nullptr;}
 if(session.work)promptHidden(session.work,false);
#endif
 if(session.task)api<void(*)(void*)>(0x203a6d4)(session.task);
 session.task=nullptr;
 for(u32 i=0;i<BUTTONS;i++){if(actor(i))api<void(*)(void*)>(0x204c134)(actor(i));if(art(i))api<void(*)(void*)>(0x203a278)(art(i));if(character(i)!=INVALID)api<void(*)(u32)>(0x204b9b8)(character(i));}
 if(session.unit)api<void(*)(void*)>(0x204bfc4)(session.unit);
 if(session.palette!=INVALID)api<void(*)(u32)>(0x204bcfc)(session.palette);
 if(session.animation!=INVALID)api<void(*)(u32)>(0x204be90)(session.animation);
 clear(&session,sizeof(session));session.palette=session.animation=INVALID;for(u32 i=0;i<BUTTONS;i++)character(i)=INVALID;
}
void upload(void*,void*){
 if(!session.work)return;
 // Reuse the native selector's animated teal shade, including its 64-frame
 // sine fade. Persistent data goes through the native palette upload queue.
 // Only unused selector entries change; the HP underline keeps its own color.
 u16 color=session.nav&&session.border!=255?at<u16>(session.work,Profile::SelectorColor):0x7fe0;
 if(session.palette!=INVALID&&(session.colors[15]!=color||session.colors[25]!=color||session.colors[47]!=color)){
  session.colors[15]=session.colors[25]=session.colors[47]=color;
  struct Palette{u32 format,extended,size;void* data;}p={3,0,96,session.colors};
  api<void(*)(u32,const void*,u32)>(0x204bd3c)(session.palette,&p,0);
 }
 for(u32 i=0;i<BUTTONS;i++){
  if(session.dirty&&art(i)){struct Character{u16 h,w;u32 format,mapping,character,size;void* data;}c={0xffff,0xffff,3,16,0,512,art(i)};api<void(*)(u32,const void*)>(0x204ba6c)(character(i),&c);}
  if(actor(i))api<void(*)(void*,u32)>(0x204c150)(actor(i),session.visible&&available(i));
 }
 session.dirty=0;
}
void hpMode(bool active){
 session.hp=active;session.repeat=0;
 if(!session.art[1])return;
 // Keep the native HP glyph unchanged; a teal underline marks HP mode.
 for(u32 y=22;y<24;y++)for(u32 x=8;x<24;x++){u32 offset=((y/8)*4+x/8)*32+(y%8)*4+x%8/2;u8& pixel=at<u8>(session.art[1],offset);u32 shift=(x%2)*4;pixel=(pixel&~(15<<shift))|((active?15:0)<<shift);}
 session.dirty=1;
}
bool configuredOn(void* w,void* c){
 if(!c||at<u32>(c,0)!=0x51415050||at<u32>(c,12)!=1)return false;
 if(at<u32>(c,4)==1)return at<u32>(c,8)==20&&at<u32>(c,16)==(0x51415050^1);
 u32 version=at<u32>(c,4),size=at<u32>(c,8);
#if defined(GAME_B) || defined(GAME_W)
 if((version!=2||size!=24)&&(version!=3||size!=44))return false;
 u32 sum=0x51415050^1,flags=version==3?6:1;bool owned=false;
#else
 if((version!=2||size!=24)&&(version!=3||size!=44)&&(version!=4||size!=48))return false;
 u32 sum=0x51415050^1,flags=version>=3?6:1;bool owned=false;
 if(version==4){
  u32 item=at<u32>(c,40);
  if(!item||item==50||item>638)return false;
  sum^=item;
 }
#endif
 for(u32 i=0;i<flags;i++){u32 flag=at<u32>(c,16+i*4);if(flag>Profile::MaxSaveFlag)return false;sum^=flag;owned|=flag!=0;}
 if(at<u32>(c,size-4)!=sum)return false;
 if(!owned)return true;
 // Capture EventWork from GameData while the native field application builds
 // this exact party request. Its lifetime belongs to the native field event.
 // A missing/mismatched owner leaves the vanilla menu available.
 return flagRequest==request(w)&&flagWork&&(!at<u32>(c,16)||!api<u32(*)(void*,u16)>(0x20191d8)(flagWork,static_cast<u16>(at<u32>(c,16))));
}
void refreshLayout(void* w){
 session.hasCandy=ownsCandy(w);u32 mask=0x1ff;
 static constexpr u16 sections[5]={1,256,2,4,248};
 for(u32 i=0;i<5;i++)if(session.sectionFlags[i]&&api<u32(*)(void*,u16)>(0x20191d8)(flagWork,static_cast<u16>(session.sectionFlags[i])))mask&=~sections[i];
 if(!session.hasCandy)mask&=~1;
 if(session.layoutReady&&mask==session.mask)return;
 session.layoutChanged=session.layoutReady;
 session.mask=mask;session.visibleCount=0;session.layoutReady=1;
 for(u32 i=0;i<BUTTONS;i++)if(available(i))session.visibleCount++;
 if(session.hp&&!available(1))hpMode(false);
 if((session.confirm==1||session.confirm==2)&&!available(2))confirmClose(w,false);
 if(session.confirm==3&&!available(RESTORE))confirmClose(w,false);
 if(session.nav&&!available(session.navItem)){
  navBorder(false);if(!mask)session.nav=0;
  else{u32 p=order(session.navItem);do{p=p==BUTTONS-1?0:p+1;}while(!available(button(p)));session.navItem=button(p);}
 }
 for(u32 i=0;i<BUTTONS;i++)if(actor(i)){const s16 xy[2]={static_cast<s16>(centerX(i)),180};api<void(*)(void*,const s16*,u32)>(0x204c16c)(actor(i),xy,0);}
}
bool enabledArchive(void* w){u32 heap=at<u16>(w,0);void* h=api<void*(*)(u32,u32,u32,const char*,u32)>(0x203a228)(heap,80,1,"party-tools",0);if(!h)return false;api<void(*)(void*)>(0x2070ca8)(h);if(!api<u32(*)(void*,const char*)>(0x2070ecc)(h,"rom:/party-tools/ui.narc")){api<void(*)(void*)>(0x203a278)(h);return false;}api<void(*)(void*)>(0x204aac8)(h);void* c=api<void*(*)(void*,u32,u32)>(0x204ab48)(h,0,heap);bool on=configuredOn(w,c);if(c)api<void(*)(void*)>(0x203a278)(c);api<void(*)(void*)>(0x204ab38)(h);return on;}
#if defined(GAME_B) || defined(GAME_W)
bool capacity(void* w,u32 heap){
#else
bool capacity(u32 heap){
#endif
 void* sys=*reinterpret_cast<void**>(nativeAddress(0x214197c));if(!sys)return false;u32 free=0;void* chars=at<void*>(sys,0x10c);for(u32 i=0;i<at<u16>(sys,0x118);i++)if(at<u32>(chars,i*64+60)&0x80000000)free++;if(free<BUTTONS)return false;void* palettes=at<void*>(sys,0x110);bool pal=false;for(u32 i=0;i<at<u16>(sys,0x11a);i++){u32 size=at<u32>(palettes,i*24+20),start=at<u32>(palettes,i*24+12);if(size&0x80000000)pal=true;else{
#if defined(GAME_B) || defined(GAME_W)
 // The native compressed registration sets only the free bit, leaving the
 // lower size bits undefined. This owned native handle spans banks 6–8.
 if(i==at<u32>(w,Profile::CompressedPaletteHandle)){if(start!=Profile::CompressedPaletteStart)return false;size=Profile::CompressedPaletteSize;}
#endif
 if(start!=INVALID&&start<512&&start+(size?size:32)>416)return false;
}}void* anim=at<void*>(sys,0x114);bool animation=false;for(u32 i=0;i<at<u16>(sys,0x11c);i++)if(at<u32>(anim,i*20+16))animation=true;return pal&&animation&&api<u32(*)(u32)>(0x2039f8c)(heap)>=18432&&api<u32(*)(u32)>(0x2039fbc)(heap)>=8192;}
void attach(void* w){
 // BSS starts zero before the first initialization; never free handle zero then.
 if(session.magic==0x53504150)dispose();else{clear(&session,sizeof(session));session.palette=session.animation=INVALID;for(u32 i=0;i<BUTTONS;i++)character(i)=INVALID;}
 if(!eligible(w))return;
 session.magic=0x53504150;session.work=w;session.error=1;session.pressed=session.border=255;
 u32 heap=at<u16>(w,0);void* h=api<void*(*)(u32,u32,u32,const char*,u32)>(0x203a228)(heap,80,1,"party-tools",0);if(!h){dispose();return;}
 api<void(*)(void*)>(0x2070ca8)(h);
 if(!api<u32(*)(void*,const char*)>(0x2070ecc)(h,"rom:/party-tools/ui.narc")){api<void(*)(void*)>(0x203a278)(h);dispose();return;}
 api<void(*)(void*)>(0x204aac8)(h);
 void* config=api<void*(*)(void*,u32,u32)>(0x204ab48)(h,0,heap);bool on=configuredOn(w,config);
#if defined(GAME_B) || defined(GAME_W)
 if(on&&at<u32>(config,4)==3)for(u32 i=0;i<5;i++)session.sectionFlags[i]=at<u32>(config,20+i*4);
#else
 if(on){
  u32 version=at<u32>(config,4);
  session.candyItem=version==4?at<u32>(config,40):622;
  if(version>=3)for(u32 i=0;i<5;i++)session.sectionFlags[i]=at<u32>(config,20+i*4);
 }
#endif
 if(config)api<void(*)(void*)>(0x203a278)(config);
 if(on)refreshLayout(w);
 #if defined(GAME_B) || defined(GAME_W)
 if(on&&!capacity(w,heap))on=false;
#else
 if(on&&!capacity(heap))on=false;
#endif
 if(on){
  void* colors=api<void*(*)(void*,u32,u32)>(0x204ab48)(h,1,heap);
  on=colors&&at<u32>(colors,0)==0x4e434c52&&at<u32>(colors,32)==96&&at<u32>(colors,36)==16;
  if(on)for(u32 i=0;i<48;i++)session.colors[i]=at<u16>(colors,40+i*2);
  if(colors)api<void(*)(void*)>(0x203a278)(colors);
 }
 if(on){
  session.error=2;session.palette=api<u32(*)(void*,u32,u32,u32,u32)>(0x204bbcc)(h,1,0,416,heap);session.animation=api<u32(*)(void*,u32,u32,u32)>(0x204be0c)(h,2,3,heap);session.unit=api<void*(*)(u32,u32,u32)>(0x204bf48)(BUTTONS,BUTTONS,heap);
  on=session.palette!=INVALID&&session.animation!=INVALID&&session.unit;
  for(u32 i=0;on&&i<BUTTONS;i++){
   session.error=3+i;art(i)=api<void*(*)(void*,u32,u32)>(0x204ab48)(h,4+i,heap);character(i)=api<u32(*)(u32,u32,u32)>(0x204b8e8)(512,0,heap);on=art(i)&&character(i)!=INVALID;
   if(on){void* sys=*reinterpret_cast<void**>(nativeAddress(0x214197c));void* resource=static_cast<u8*>(at<void*>(sys,0x10c))+character(i)*64;on=!api<u32(*)(void*)>(0x203cb14)(static_cast<u8*>(resource)+0x2c);}
   if(on){struct ActorData{u16 x,y,sequence;u8 priority,bg;}data={static_cast<u16>(centerX(i)),180,static_cast<u16>(i),0,0};actor(i)=api<void*(*)(void*,u32,u32,u32,const void*,u32,u32)>(0x204c06c)(session.unit,character(i),session.palette,session.animation,&data,0,heap);on=actor(i);if(on){api<void(*)(void*,u32)>(0x204c54c)(actor(i),1);api<void(*)(void*,u32)>(0x204c150)(actor(i),0);}}
  }
 }
 api<void(*)(void*)>(0x204ab38)(h);
 if(on){session.dirty=1;session.task=api<void*(*)(void*,void*,u32)>(0x20056fc)(reinterpret_cast<void*>(upload),nullptr,2);on=session.task;}
 if(!on){dispose();return;}session.error=0;
#ifdef BOUNDLESS_BLACK
 closePartyPrompt(w,at<void*>(w,Profile::Prompt));
#else
 blank(w,at<void*>(w,Profile::Prompt));promptHidden(w,true);
#endif
 hideCancel(w);
}
void redraw(void* w,u32 slot){
 void* t=at<void*>(w,Profile::Plates+slot*4);void* mon=selected(w,slot);if(!t||!mon)return;
 u16 hp=get(mon,160);at<u16>(t,6)=at<u16>(t,8)=hp;ov<void(*)(void*,void*)>(0x219f350)(w,t);
#if defined(GAME_B) || defined(GAME_W)
 // BW1's palette indices differ. Its native selector chooses both the living
 // and fainted colors and keeps the selected card's animated border intact.
 ov<void(*)(void*,void*,u32)>(0x219f008)(w,t,slot==at<u32>(w,Profile::Slot));
#else
 ov<void(*)(void*,void*,u32)>(0x219f0e0)(w,t,hp?0:6);
#endif
}
void candy(void* w,void* mon,u32 slot){
 if(!ownsCandy(w)||get(mon,158)>=100)return;
#ifndef BOUNDLESS_BLACK
 promptHidden(w,false);
#endif
 session.request=request(w);session.oldMode=at<u32>(session.request,Profile::Mode);session.oldItem=at<u16>(session.request,Profile::Item);session.candy=1;
 at<u32>(session.request,Profile::Mode)=5;at<u16>(session.request,Profile::Item)=candyItemId();at<u32>(session.request,Profile::Selected)=slot;at<void*>(w,Profile::Pokemon)=mon;
 // Enter the native medicine route after its selection check. It owns level
 // changes, stats, friendship, learned moves, messages and evolution checks.
 ov<void(*)(void*)>(0x219b30c)(w);
}
extern "C" u32 PaInit(void* w){
 u32 r=ov<u32(*)(void*)>(0x2199bc8)(w);
 if(r){
  attach(w);fallbackWork=eligible(w)&&session.work!=w?w:nullptr;
  if(fallbackWork){
   void* prompt=at<void*>(w,Profile::Prompt);
#ifdef BOUNDLESS_BLACK
   openPartyPrompt(w,prompt);
#endif
   ov<void(*)(void*,void*,u32)>(0x219f880)(w,prompt,9);
  }
 }
 return r;
}
#if defined(GAME_B) || defined(GAME_W)
// BW1 builds the request in the field overlay. Capture its native GameData
// owner after construction, including requests returning from move selection.
extern "C" void* PaRequest(void* field,u32 mode,u32 previous,const void* data){
 void* r=ov<void*(*)(void*,u32,u32,const void*)>(0x215b818)(field,mode,previous,data);
 void* game=api<void*(*)(void*)>(0x20120f4)(at<void*>(at<void*>(field,0x18),0));
 flagRequest=r;flagWork=r&&game?api<void*(*)(void*)>(0x2017394)(game):nullptr;
 if(medicineOwner==field&&medicineStage>=2){
  if(medicineStage==3&&r){at<u32>(r,Profile::Mode)=medicineMode;at<u16>(r,Profile::Item)=medicineItem;medicineOwner=nullptr;medicineStage=0;}
  else{medicineOwner=r;medicineStage=r?1:0;}
 }
 return r;
}
#else
#ifndef PARTY_SPLIT_UI
extern "C" void* PaRequest(void* game,u32 mode,void* party,u32 heap){void* r=api<void*(*)(void*,u32,void*,u32)>(0x2034c80)(game,mode,party,heap);flagRequest=r;flagWork=r?api<void*(*)(void*)>(0x2017394)(game):nullptr;return r;}
#endif
#endif
#ifdef BOUNDLESS_BLACK
extern "C" void* PaFieldRequest(void* field,u32 mode,u32 previous,const void* data){
 void* req=ov<void*(*)(void*,u32,u32,const void*)>(0x215b818)(field,mode,previous,data);
 if(candyMoveReturn.field==field){
  candyMoveReturn.field=nullptr;
  if(req&&previous==SummaryApp&&at<u32>(req,Profile::Mode)==ResumeCandyMode&&at<u16>(req,Profile::Item)==candyItemId())
   candyMoveReturn.request=req;
 }
 return req;
}
extern "C" u32 PaSummaryReturn(void* field,void* data){
 u32 result=ov<u32(*)(void*,void*)>(0x215bd30)(field,data);
 if(candyMoveReturn.field==field&&result!=4)candyMoveReturn.field=nullptr;
 return result;
}
#endif
extern "C" u32 PaEnd(void* w){if(session.work==w){if(session.candy&&(at<u32>(request(w),Profile::Result)==5||at<u32>(request(w),Profile::Result)==9)){
#if defined(GAME_B) || defined(GAME_W)
 medicineOwner=request(w);medicineStage=1;medicineMode=session.oldMode;medicineItem=session.oldItem;session.candy=0;
#elif defined(BOUNDLESS_BLACK)
 if(at<u32>(request(w),Profile::Result)==LearnMoveResult){
  candyMoveReturn={request(w),nullptr,session.oldMode,session.oldItem};
  session.candy=0;
 }else evolutionOwner=request(w);
#else
 evolutionOwner=request(w);
#endif
 }restoreCandy();dispose();}
#if defined(GAME_B) || defined(GAME_W)
 if(medicineOwner==request(w)&&medicineStage==1&&at<u32>(request(w),Profile::Result)!=5&&at<u32>(request(w),Profile::Result)!=9){medicineOwner=nullptr;medicineStage=0;}
#elif defined(BOUNDLESS_BLACK)
 if(candyMoveReturn.request==request(w)){
  u32 result=at<u32>(request(w),Profile::Result);
  if(result!=LearnMoveResult)candyMoveReturn.request=nullptr;
  if(result==EvolutionResult)evolutionOwner=request(w);
 }
#endif
 if(flagRequest==request(w)){flagRequest=nullptr;flagWork=nullptr;}if(fallbackWork==w)fallbackWork=nullptr;return ov<u32(*)(void*)>(0x2199de8)(w);}
extern "C" void PaPrompt(void* w,void* p,u32 message){
#ifdef BOUNDLESS_BLACK
 if(message==9&&eligible(w)&&(session.work==w||(fallbackWork!=w&&enabledArchive(w)))){
  closePartyPrompt(w,p);
  return;
 }
 ov<void(*)(void*,void*,u32)>(0x219f880)(w,p,message);
#else
 if(fallbackWork!=w&&eligible(w)&&message==9&&enabledArchive(w))blank(w,p);
 else{if(session.work==w)session.nativePrompt=1;promptHidden(w,false);ov<void(*)(void*,void*,u32)>(0x219f880)(w,p,message);}
#endif
}
#ifdef BOUNDLESS_BLACK
bool toolbarCandy(void* w,u32 item){
 if(item!=candyItemId())return false;
 void* req=request(w);
 return candyMoveReturn.request==req||(session.work==w&&session.candy&&session.request==req);
}
extern "C" u32 PaCandyRemaining(void* w,u32 item){
 // The item-result callback branches on zero, even when subtraction is skipped.
 if(toolbarCandy(w,item))return 1;
 return ov<u32(*)(void*,u32)>(0x219e674)(w,item);
}
extern "C" void PaSubtract(void* w,u32 item){
 // v1.0.6 routes ordinary item uses through its custom subtraction handler.
 if(!toolbarCandy(w,item))reinterpret_cast<void(*)(void*,u32)>(0x022003ad)(w,item);
}
#else
extern "C" void PaSubtract(void* w,u32 item){if(session.work!=w||!session.candy)ov<void(*)(void*,u32)>(0x219e688)(w,item);}
#endif
extern "C" u32 PaTick(void* w){
 if(session.work==w){session.layoutChanged=0;u32 x=0,y=0;bool down=api<u32(*)(u32*,u32*)>(0x203dab0)(&x,&y);session.edge=down&&!session.held;session.held=down;if(eligible(w))refreshLayout(w);session.visible=eligible(w)&&at<u8>(w,12)==2&&at<u8>(w,14)==1&&!session.confirm;
#ifndef BOUNDLESS_BLACK
  if(session.candy&&at<u8>(w,12)==2){restoreCandy();at<u32>(request(w),Profile::Result)=0;blank(w,at<void*>(w,Profile::Prompt));session.visible=1;}
#endif
 }
 u32 r=ov<u32(*)(void*)>(0x2199ed0)(w);
#if defined(GAME_B) || defined(GAME_W)
 if(medicineOwner==request(w)&&medicineStage==1&&at<u8>(w,12)==2){
  at<u32>(request(w),Profile::Mode)=medicineMode;at<u16>(request(w),Profile::Item)=medicineItem;at<u32>(request(w),Profile::Result)=0;
  medicineOwner=nullptr;medicineStage=0;attach(w);
  fallbackWork=session.work!=w?w:nullptr;
  if(fallbackWork)ov<void(*)(void*,void*,u32)>(0x219f880)(w,at<void*>(w,Profile::Prompt),9);
 }
#elif defined(BOUNDLESS_BLACK)
 if(candyMoveReturn.request==request(w)&&at<u8>(w,12)==2){
  void* req=candyMoveReturn.request;
  at<u32>(req,Profile::Mode)=candyMoveReturn.oldMode;
  at<u16>(req,Profile::Item)=candyMoveReturn.oldItem;
  at<u32>(req,Profile::Result)=0;
  candyMoveReturn.request=nullptr;
  attach(w);
  fallbackWork=session.work!=w?w:nullptr;
  if(fallbackWork){
   void* prompt=at<void*>(w,Profile::Prompt);
   openPartyPrompt(w,prompt);
   ov<void(*)(void*,void*,u32)>(0x219f880)(w,prompt,9);
  }
 }
#endif
 if(session.work==w){
#ifdef BOUNDLESS_BLACK
  if(session.candy&&at<u8>(w,12)==2){
   restoreCandy();at<u32>(request(w),Profile::Result)=0;
   closePartyPrompt(w,at<void*>(w,Profile::Prompt));
  }
#endif
  session.visible=eligible(w)&&at<u8>(w,12)==2&&at<u8>(w,14)==1&&!session.confirm;
#ifdef BOUNDLESS_BLACK
  if(session.visible)closePartyPrompt(w,at<void*>(w,Profile::Prompt));
#else
  promptHidden(w,eligible(w)&&!session.candy&&!session.confirm&&!session.nativePrompt&&Profile::hideSelectionFrame(at<u8>(w,12)));
#endif
  hideCancel(w);
 }
 return r;
}
void pixel(void* art,u32 x,u32 y,u32 value){u32 offset=((y/8)*4+x/8)*32+(y%8)*4+x%8/2;u8& p=at<u8>(art,offset);u32 shift=(x%2)*4;p=(p&~(15<<shift))|(value<<shift);}
void navBorder(bool on){
 u32 next=on?session.navItem:255;if(next==session.border)return;
 for(u32 i=0;i<BUTTONS;i++)if(art(i)&&(i==next||i==session.border))for(u32 y=3;y<29;y++)for(u32 x=3;x<29;x++){
  if(x>6&&x<26&&y>5&&y<26)continue;
  u32 color=0;if(i==next){bool edge=(x==6||x==26||y==4||y==27)&&x>=6&&x<=26&&y>=4&&y<=27;color=edge?(i<3?9:15):0;}
  pixel(art(i),x,y,color);
 }
 session.border=next;session.dirty=1;
}
void navExit(){session.nav=0;navBorder(false);}
u32 nextExp(void* mon){u32 level=get(mon,158);return level<100?api<u32(*)(u32,u32,u32)>(0x201d5e0)(get(mon,5),get(mon,111),level+1):0;}
void printOwned(void* w,const u16* chars){
 void* p=at<void*>(w,Profile::Prompt);blank(w,p);
 api<void(*)(void*,const u16*)>(0x2048640)(session.confirmText,chars);
 void* bitmap=api<void*(*)(void*)>(0x2048520)(at<void*>(p,4));
 api<void(*)(void*,void*,u32,u32,void*,void*,u32)>(0x2021ca8)(at<void*>(p,40),bitmap,1,1,session.confirmText,at<void*>(w,Profile::Message),0x440);at<u32>(p,36)=1;
}
void fullRestore(void* w);
void confirmClose(void* w,bool accept){
 bool heal=session.confirm==3&&accept;
 void* mon=selected(w,session.slot);if(session.confirm==1&&accept&&mon){u32 limit=nextExp(mon);if(limit&&get(mon,8)<limit){
  api<void(*)(void*,u32,u32)>(0x201cd48)(mon,8,limit-1);
  u16 nickname[11],chars[32];for(u32 i=0;i<11;i++)nickname[i]=0xffff;
  api<u32(*)(void*,u32,void*)>(0x201cd24)(mon,0x74,nickname);
  u32 n=0;for(;n<10&&nickname[n]&&nickname[n]!=0xffff;n++)chars[n]=nickname[n];
  const char* suffix="'s xp was edged!";for(u32 i=0;suffix[i];i++)chars[n++]=suffix[i];chars[n]=0xffff;
  session.confirm=2;printOwned(w,chars);sound();return;
 }}
 void* p=at<void*>(w,Profile::Prompt);
#ifdef BOUNDLESS_BLACK
 closePartyPrompt(w,p);
#else
 blank(w,p);
#endif
 if(session.confirmText)api<void(*)(void*)>(0x2048590)(session.confirmText);
 session.confirmText=nullptr;session.confirm=0;session.visible=1;
#ifndef BOUNDLESS_BLACK
 promptHidden(w,true);
#endif
 if(heal)fullRestore(w);else sound();
}
bool openConfirm(void* w,u32 slot,const char* label,u32 state){
 void* p=at<void*>(w,Profile::Prompt);if(!p)return false;
#ifndef BOUNDLESS_BLACK
 if(!at<void*>(p,4))return false;
#endif
 // A native, owned string remains alive until the printer is reset on cancel,
 // confirmation or shutdown. Opening a question never changes party data.
 void* text=api<void*(*)(u32,u32)>(0x204855c)(32,at<u16>(w,0));if(!text)return false;
 u16 chars[32];u32 i=0;for(;label[i];i++)chars[i]=label[i];chars[i]=0xffff;
 session.slot=slot;session.confirmText=text;session.confirm=state;session.visible=0;navBorder(false);
#ifdef BOUNDLESS_BLACK
 openPartyPrompt(w,p);
#else
 promptHidden(w,false);
#endif
 printOwned(w,chars);return true;
}
void xp(void* w,void* mon,u32 slot){
 if(nextExp(mon))openConfirm(w,slot,"Edge XP? A:YES B:NO",1);
}
void fullRestore(void* w){
 hpMode(false);
 u32 count=api<u32(*)(void*)>(0x201fe24)(at<void*>(request(w),0));
 for(u32 i=0;i<count&&i<6;i++){
  void* mon=selected(w,i);if(!mon)continue;
  api<void(*)(void*,u32,u32)>(0x201cd48)(mon,160,get(mon,161));
  api<void(*)(void*,u32,u32)>(0x201cd48)(mon,157,0);
  api<void(*)(void*)>(0x201d1f4)(mon); // Native PP recovery includes PP Ups and skips empty moves.
  void* tile=at<void*>(w,Profile::Plates+i*4);if(tile){ov<void(*)(void*,void*,void*,u32)>(0x219f290)(w,tile,mon,0);ov<void(*)(void*,void*,u32)>(0x219f008)(w,tile,i==at<u32>(w,Profile::Slot));}
 }
 api<void(*)(u32)>(0x2006254)(Profile::RecoverySound);
}
void activate(void* w,u32 hit){
 if(!available(hit))return;
 if(hit==RESTORE){u32 slot=session.hp||session.nav?session.slot:at<u32>(w,Profile::Slot);hpMode(false);if(openConfirm(w,slot,"Heal Party? A:Yes B:No",3))sound();return;}
 u32 slot=session.hp||session.nav?session.slot:at<u32>(w,Profile::Slot);void* mon=selected(w,slot);if(!mon)return;
 if(hit==0&&!ownsCandy(w))return;
 sound();if(hit==0)candy(w,mon,slot);else if(hit==1){session.slot=slot;hpMode(!session.hp);}else if(hit==2){hpMode(false);xp(w,mon,slot);}else {
  hpMode(false);
#if defined(GAME_B) || defined(GAME_W)
  u32 status=Profile::StatusMasks[hit-3];bool remove=Profile::matchesStatus(get(mon,157),hit-3);
#else
  const u32 statuses[5]={2,5,4,3,1};u32 status=statuses[hit-3];bool remove=get(mon,157)==status;
#endif
  if(remove||get(mon,160)){api<void(*)(void*,u32,u32)>(0x201cd48)(mon,157,remove?0:status);ov<void(*)(void*,void*,void*,u32)>(0x219f290)(w,at<void*>(w,Profile::Plates+slot*4),mon,0);ov<void(*)(void*,void*,u32)>(0x219f008)(w,at<void*>(w,Profile::Plates+slot*4),1);}
 }
}
extern "C" void PaIdle(void* w){
 if(session.work!=w||(!session.visible&&!session.confirm)||at<u8>(w,14)!=1){ov<void(*)(void*)>(0x219bb48)(w);return;}
 if(session.layoutChanged){session.repeat=0;return;}
 u32 pressed=api<u32(*)()>(0x203df28)(),held=api<u32(*)()>(0x203df4c)();u32 x=0,y=0;bool down=api<u32(*)(u32*,u32*)>(0x203dab0)(&x,&y);int hit=-1;
 if(down&&y>=168&&y<192)for(u32 i=0;i<BUTTONS;i++)if(available(i)&&x>=centerX(i)-10&&x<centerX(i)+10)hit=i;
 // The native Cancel and checkmark sprites are removed; their old touch area
 // cannot become an invisible way to cancel the party screen.
 if(!session.confirm&&down&&y>=168&&y<192&&x>=184&&x<228)return;
 if(session.confirm){at<u32>(w,Profile::Slot)=session.slot;if(session.confirm==2){if((pressed&3)||(session.edge&&down&&y>=168&&y<192))confirmClose(w,false);}else if(pressed&2)confirmClose(w,false);else if(pressed&1)confirmClose(w,true);else if(session.edge&&down&&y>=168&&y<192){u32 yes=session.confirm==3?74:54,no=session.confirm==3?106:90;if(x>=yes&&x<no)confirmClose(w,true);else if(x>=no&&x<184)confirmClose(w,false);}return;}
 if(pressed&0x200){hpMode(false);if(session.nav)navExit();else{if(!session.visibleCount)return;session.nav=1;session.slot=at<u32>(w,Profile::Slot);u32 p=0;while(!available(button(p)))p++;session.navItem=button(p);navBorder(true);}sound();return;}
 if(session.nav){at<u32>(w,Profile::Slot)=session.slot;if(pressed&2){hpMode(false);navExit();sound();return;}navBorder(true);}
 if(session.hp){
  at<u32>(w,Profile::Slot)=session.slot;
  if((pressed&3)||(session.edge&&hit==1)){hpMode(false);sound();return;}
  if(session.edge&&hit>=2)hpMode(false);
  else {
   void* mon=selected(w,session.slot);if(!mon){hpMode(false);return;}
   u32 direction=held&0x30;if(!direction||direction==0x30){session.repeat=0;return;}
   bool step=(pressed&0x30)||session.repeat==0||session.repeat>=12;
   if(step){u32 hp=get(mon,160),max=get(mon,161);u32 next=direction==0x10?(hp<max?hp+1:hp):(hp?hp-1:0);if(next!=hp){api<void(*)(void*,u32,u32)>(0x201cd48)(mon,160,next);redraw(w,session.slot);}}
   if(session.repeat<12){session.repeat++;}
   return;
  }
 }
 if(hit>=0){if(session.edge){if(session.nav){session.navItem=hit;navBorder(true);}activate(w,hit);}return;}
 if(session.nav){
  u32 direction=held&0x30;if(!direction||direction==0x30)session.repeat=0;
  else{bool step=(pressed&0x30)||session.repeat==0||session.repeat>=16;if(step){do{u32 p=order(session.navItem);p=direction==0x10?(p==BUTTONS-1?0:p+1):(p?p-1:BUTTONS-1);session.navItem=button(p);}while(!available(session.navItem));session.repeat=12;navBorder(true);moveSound();}else session.repeat++;}
  if(pressed&1){activate(w,session.navItem);}
  return;
 }
 ov<void(*)(void*)>(0x219bb48)(w);
}
#ifndef PARTY_SPLIT_UI
extern "C" u32 PaPartyReturn(void* w,void* data){
#if defined(GAME_B) || defined(GAME_W)
 if(medicineOwner==data&&medicineStage==1){medicineOwner=w;medicineStage=2;}
#else
 if(evolutionOwner==data)evolutionOwner=w;
#ifdef BOUNDLESS_BLACK
 if(candyMoveReturn.request==data){
  candyMoveReturn.request=nullptr;
  candyMoveReturn.field=w;
 }
#endif
#endif
 return ov<u32(*)(void*,void*)>(0x215ba0c)(w,data);
}
extern "C" u32 PaEvolutionReturn(void* w){u32 r=ov<u32(*)(void*)>(0x215c3e4)(w);
#if defined(GAME_B) || defined(GAME_W)
 if(medicineOwner==w&&medicineStage==2){medicineStage=3;at<u32>(w,4)=0;at<u32>(w,12)=0;return 4;}
#else
 if(evolutionOwner==w){evolutionOwner=nullptr;at<u32>(w,4)=0;at<u32>(w,12)=0;return 4;}
#endif
 return r;
}
#endif
