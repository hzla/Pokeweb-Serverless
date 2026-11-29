#include "render.h"
#include "diagnostics.h"
#include "render_math.h"
#include <limits.h>
#ifdef FW_NATIVE_BEHAVIOR
#include "native_follow.h"
#ifdef FW_ARCEUS_SURF
#include "surf.h"
#endif
#endif
#if defined(FW_NATIVE_BEHAVIOR) && defined(FW_MOUNT)
#include "land.h"
#endif
/* Audited IRDO billboard/camera layouts, also used by the effect snapshots. */
typedef struct { uint16_t geom,pad; FwPoint position; uint16_t frame; int16_t sx,sy; uint16_t rotation,flags,pad2; } Billboard;
_Static_assert(sizeof(Billboard)==28,"billboard ABI");
void fwr_anchor(Actor *a,unsigned face){
 if(!a)return;
#ifdef FW_NATIVE_BEHAVIOR
#ifdef FW_MOUNT
 if(!fwland_active())
#endif
 {a->dimensions[4]=a->descriptor[15];return;}
#endif
 /* Native control Z is added to both the model and its attached shadow. The
  * follower's logical world/grid position and collision remain unchanged. */
 int z=(int8_t)a->descriptor[15]+(face==0?-FWR_NORTH_ANCHOR_Z:face==1?6:0);
 if(z>=INT8_MIN&&z<=INT8_MAX)a->dimensions[4]=(uint8_t)(int8_t)z;
}
#ifdef FW_DIAGNOSTICS
__attribute__((visibility("default"))) volatile struct {
 uint32_t magic,version,frames,actor,size,applied;int32_t policy,before,after;
 FwPoint axis,native,submitted;int32_t nativeSX,submittedSX;
} FollowingRenderDebug={.magic=0x44525746,.version=1};
#endif
static struct {
 Actor *actor; Vec world,native; uint16_t resource;
 FwrEffectPose submitted;
 Actor *player;Vec playerWorld;FwrEffectPose playerSubmitted;
} effectPose;
/* Work points 24 bytes into a fixed-pool task; leave the complete checked
 * task span inside real RAM, including the original 192-byte tail margin. */
int fwr_grass_work_valid(const void *work){
 uintptr_t address=(uintptr_t)work;
 if(address<0x02000018u||(address&3u))return 0;
 if(address<=0x023fff40u)return 1;
 return address<=0x02ffff40u&&CALL(0x0207acb9,int(*)(void))()!=0;
}
void fwr_grass_clear(void){effectPose.actor=effectPose.player=0;}
void fwr_effects_draw(void *system,void *camera,void *light,Actor *a){
 /* Native grass quads retain their task work in renderer slot +36. Walk the
  * live slots rather than remembering entry calls: retail player steps and
  * shared/recycled tiles need the same correction as follower-created grass. */
 Billboard *changed[8];Billboard original[8];unsigned count=0;
 if(system&&camera&&a&&effectPose.actor==a&&!(a->flags&4u)
    &&effectPose.world.x==a->world.x&&effectPose.world.y==a->world.y&&effectPose.world.z==a->world.z){
  void *scene=PTR(system,4);
  FwrCamera view={*(FwPoint*)((uint8_t*)camera+32),*(FwPoint*)((uint8_t*)camera+56),U32(camera,0)};
  unsigned capacity=*(uint16_t*)((uint8_t*)system+0x1c);
  uint8_t *slots=PTR(system,0x18);
  Actor *player=effectPose.player;
  int playerLive=player&&player->system==a->system&&!(player->flags&4u)&&
   player->world.x==effectPose.playerWorld.x&&player->world.y==effectPose.playerWorld.y&&player->world.z==effectPose.playerWorld.z;
  for(unsigned i=0;scene&&slots&&capacity<=256&&i<capacity&&count<8;++i){
   uint8_t *slot=slots+i*40;
   unsigned index=U32(slot,0);if(index>=*(uint16_t*)((uint8_t*)scene+14))continue;
   uint8_t *work=PTR(slot,36);
   /* Other effect kinds also use opaque work pointers. Check the native RAM
    * range before looking for the exact fixed-pool grass descriptor. */
   if(!fwr_grass_work_valid(work))continue;
   uint8_t *task=work-24;
   /* Active task, exact grass callbacks, and the live actor stamp. Pool
    * recycling cannot turn a stale token into an unrelated NPC effect. */
   if(U32(task,4)!=1||U32(task,188)!=0x021a419du||U32(task,196)!=0x021a428du)continue;
   Actor *owner=PTR(work,8);void *controller=PTR(work,4);
   if((owner!=a&&(!playerLive||owner!=player))||!controller||PTR(controller,4)!=system
      ||*(uint16_t*)(work+40)!=owner->id||*(uint16_t*)(work+42)!=owner->model
      ||*(uint16_t*)(work+44)!=owner->zone||*(uint16_t*)(work+48)!=i
      ||*(int32_t*)(work+12)!=owner->grid[0]||*(int32_t*)(work+16)!=owner->grid[2])continue;
   Billboard *b=(Billboard*)PTR(scene,8)+index;
   if((b->geom>>14)!=0||(b->geom&0x3fffu)==0x3fffu||!(b->flags&512))continue;
   FwrPose native={b->position,b->sx,b->sy},out;
   FwrPose followerBody={{effectPose.submitted.position.x,effectPose.submitted.position.y,effectPose.submitted.position.z},effectPose.submitted.sx,effectPose.submitted.sy};
   FwrPose playerBody={{effectPose.playerSubmitted.position.x,effectPose.playerSubmitted.position.y,effectPose.playerSubmitted.position.z},effectPose.playerSubmitted.sx,effectPose.playerSubmitted.sy};
   const FwrPose *body=owner==a?&followerBody:&playerBody;
   const FwrPose *other=playerLive?(owner==a?&playerBody:&followerBody):0;
   if(fwr_cover_feet(&native,body,other,&view,&out)){
    changed[count]=b;original[count++]=*b;
    b->position=out.position;b->sx=(int16_t)out.sx;b->sy=(int16_t)out.sy;
   }
  }
 }
 CALL(0x0204f685,void(*)(void*,void*,void*))(system,camera,light);
 for(unsigned i=0;i<count;++i)*changed[i]=original[i];
}
static Billboard *billboard(void *system,Actor *a);
int fwr_effect_pose(Actor *actor,const Vec *native,FwrEffectPose *out){
#ifdef FW_NATIVE_BEHAVIOR
#ifdef FW_MOUNT
 if(!fwland_active())
#endif
#ifdef FW_ARCEUS_SURF
 if(!fwsurf_active())
#endif
 {
  extern int fwfield_art_y(const Actor*);
  if(!actor||!native||!out||!actor->system)return 0;
  void *fieldBl=PTR(actor->system,0x28),*system=fieldBl?PTR(fieldBl,4):0;
  Billboard *body=system?billboard(system,actor):0;
  if(!body)return 0;
  void *field=((ActorSystem*)actor->system)->field;
  void *view=field?CALL(0x021804d5,void*(*)(void*))(field):0;
  void *camera=view?CALL(0x021862f5,void*(*)(void*))(view):0;
  FwPoint input={native->x,native->y,native->z},position;
  if(!fwn_body_position(actor,camera,&input,fwfield_art_y(actor),&position))return 0;
  *out=(FwrEffectPose){{position.x,position.y,position.z},body->sx,body->sy};return 1;
 }
#endif
 if(!actor||!native||!out||effectPose.actor!=actor||
    effectPose.resource!=*(uint16_t*)(actor->descriptor+16)||
    effectPose.world.x!=actor->world.x||effectPose.world.y!=actor->world.y||effectPose.world.z!=actor->world.z||
    effectPose.native.x!=native->x||effectPose.native.y!=native->y||effectPose.native.z!=native->z)return 0;
 *out=effectPose.submitted;return 1;
}
static Billboard *billboard(void *system,Actor *a){
 if(!a||!(a->flags&1)||(a->flags&4)||!a->system)return 0;
 void *fieldBl=PTR(a->system,0x28);if(!fieldBl||PTR(fieldBl,4)!=system)return 0;
 void *scene=PTR(system,4),*slots=PTR(system,0x18);
 unsigned id=*(uint16_t*)a->drawWork;
 if(!scene||!slots||id>=*(uint16_t*)((uint8_t*)system+0x1c))return 0;
 unsigned index=U32(slots,id*40);
 if(index>=*(uint16_t*)((uint8_t*)scene+14)||!PTR(scene,8))return 0;
 Billboard *b=(Billboard*)PTR(scene,8)+index;
 if((b->geom>>14)!=0||!(b->flags&512))return 0;
 return b;
}
/* Only a follower close enough to touch the player on screen needs a player
 * depth correction. In particular, a follower trailing off to the side must
 * not change the player's ordering against unrelated NPCs. */
static int near_player(const Actor *follower,const Actor *player){
 int32_t radius=follower->descriptor[7]==2?2*FW_TILE:3*FW_TILE/2;
 int64_t dx=(int64_t)follower->world.x-player->world.x;
 int64_t dz=(int64_t)follower->world.z-player->world.z;
 return dx>=-radius&&dx<=radius&&dz>=-radius&&dz<=radius;
}
/* The player's temporary foreground shift must stop before any nearby native
 * NPC that the unmodified player would be behind. An almost-tied center depth
 * is not enough for whole textured billboards: leave a visible depth budget
 * for the native NPC instead of letting the follower correction reorder it. */
static int32_t player_advance_limit(void *system,const Billboard *player,
                                   const Billboard *follower,FwPoint direction){
 void *scene=PTR(system,4);
 if(!scene||!PTR(scene,8))return 0;
 unsigned count=*(uint16_t*)((uint8_t*)scene+14);
 if(count>256)return 0;
 Billboard *entries=(Billboard*)PTR(scene,8);
 int32_t limit=2*FW_TILE;
 for(unsigned i=0;i<count;i++){
  const Billboard *other=entries+i;
  if(other==player||other==follower||(other->geom>>14)!=0||
     !(other->flags&512)||other->sx<=0||other->sy<=0)continue;
  int64_t dx=(int64_t)other->position.x-player->position.x;
  int64_t dy=(int64_t)other->position.y-player->position.y;
  int64_t dz=(int64_t)other->position.z-player->position.z;
  if(dx < -2*FW_TILE||dx > 2*FW_TILE||
     dz < -2*FW_TILE||dz > 2*FW_TILE||
     dy < -2*FW_TILE||dy > 2*FW_TILE)continue;
  int32_t depth=(int32_t)((dx*direction.x+dy*direction.y+dz*direction.z)/4096);
  if(depth>0){
   int32_t allowed=depth>FWR_NATIVE_FOREGROUND_GAP?depth-FWR_NATIVE_FOREGROUND_GAP:0;
   if(allowed<limit)limit=allowed;
  }
 }
 return limit;
}
#ifdef FW_STOCK
static int ram_span(const void *pointer,unsigned bytes){
 uintptr_t at=(uintptr_t)pointer;
 if((at&3u)||at<0x02000000u||bytes>0x01000000u)return 0;
 if(at<=0x02400000u-bytes)return 1;
 return at<=0x03000000u-bytes&&CALL(0x0207acb9,int(*)(void))()!=0;
}
/* Audited native mapper/prop-bank layouts. Borrow loaded resources only;
 * never request a chunk, change a prop, or retain a pointer across draws. */
static int32_t prop_advance_limit(Actor *owner,const FwrPose *body,const FwrCamera *camera){
 int32_t limit=2*FW_TILE;
 void *field=owner&&owner->system?PTR(owner->system,64):0;
 if(!ram_span(field,0x54))return limit;
 void *mapper=PTR(field,0x50);
 if(!ram_span(mapper,0x68))return limit;
 void *props=PTR(mapper,0x64);
 if(!ram_span(props,0x1468)||PTR(props,4)!=mapper)return limit;
 unsigned count=U32(props,0x224);void *bank=PTR(props,0x220);
 if(!count||count>512||!ram_span(bank,count*8))return limit;
 FwPoint base=*(FwPoint*)((uint8_t*)mapper+0x54);
 for(unsigned i=0;i<288;++i){
  uint8_t *holder=(uint8_t*)props+0x268+i*16;
  void *chunk=PTR(holder,0),*instance=PTR(holder,12);
  if(!*(uint16_t*)(holder+10)||!ram_span(chunk,0xdc)||!ram_span(instance,20)||!*(uint16_t*)chunk)continue;
  unsigned index=U32(instance,0);
  if(index>=count)continue;
  void *actor=PTR(bank,index*8);
  if(!ram_span(actor,12))continue;
  void *model=PTR(actor,0);
  if(!ram_span(model,16))continue;
  void *object=PTR(model,4);
  if(!ram_span(object,8))continue;
  void *data=PTR(object,4);
  if(!ram_span(data,64))continue;
  int scale=(int32_t)U32(data,56);
  const int16_t *box=(const int16_t*)((uint8_t*)data+44);
  if(scale<=0||scale>64*4096||box[3]<=0||box[4]<=0||box[5]<=0)continue;
  FwPoint local=*(FwPoint*)((uint8_t*)instance+4),origin=*(FwPoint*)((uint8_t*)chunk+4),corners[8];
  int64_t x=(int64_t)base.x+origin.x+local.x,y=(int64_t)base.y+origin.y+local.y,z=(int64_t)base.z+origin.z+local.z;
  if(x<INT32_MIN||x>INT32_MAX||y<INT32_MIN||y>INT32_MAX||z<INT32_MIN||z>INT32_MAX)continue;
  unsigned rotation=*(uint16_t*)((uint8_t*)instance+16),at=(rotation>>4)*4;
  int sin=*(int16_t*)(uintptr_t)(0x020946e8u+at),cos=*(int16_t*)(uintptr_t)(0x020946eau+at);
  int valid=1;
  for(unsigned j=0;j<8;++j){
   int64_t bx=(int64_t)(box[0]+((j&1)?box[3]:0))*scale/4096;
   int64_t by=(int64_t)(box[1]+((j&2)?box[4]:0))*scale/4096;
   int64_t bz=(int64_t)(box[2]+((j&4)?box[5]:0))*scale/4096;
   int64_t wx=x+(bx*cos+bz*sin)/4096,wy=y+by,wz=z+(-bx*sin+bz*cos)/4096;
   if(wx<INT32_MIN||wx>INT32_MAX||wy<INT32_MIN||wy>INT32_MAX||wz<INT32_MIN||wz>INT32_MAX){valid=0;break;}
   corners[j]=(FwPoint){(int32_t)wx,(int32_t)wy,(int32_t)wz};
  }
  if(valid){
   int32_t minX=corners[0].x,maxX=minX,minZ=corners[0].z,maxZ=minZ;
   for(unsigned j=1;j<8;++j){
    if(corners[j].x<minX)minX=corners[j].x;
    if(corners[j].x>maxX)maxX=corners[j].x;
    if(corners[j].z<minZ)minZ=corners[j].z;
    if(corners[j].z>maxZ)maxZ=corners[j].z;
   }
   /* Reject distant volumes before the perspective projection/divisions.
    * Only nearby model footprints can cross our bounded depth shifts. */
   if((int64_t)owner->world.x<minX-2ll*FW_TILE||(int64_t)owner->world.x>maxX+2ll*FW_TILE||
      (int64_t)owner->world.z<minZ-2ll*FW_TILE||(int64_t)owner->world.z>maxZ+2ll*FW_TILE)continue;
   int32_t cap=fwr_box_advance_limit(body,camera,corners);if(cap<limit)limit=cap;
  }
 }
 return limit;
}
#endif
void fwr_draw(void *system,void *camera,void *light,Actor *a,Actor *player,int sprite_y){
 Billboard *b=0,*p=0;FwrPose original={0},adjusted,playerOriginal={0};FwrResult result={0};int applied=0,changed=0,playerChanged=0,lightingChanged=0;uint16_t originalFlags=0;
 effectPose.actor=effectPose.player=0;
 FW_DIAG(FollowingRenderDebug.frames++);FW_DIAG(FollowingRenderDebug.applied=0);FW_DIAG(FollowingRenderDebug.actor=(uint32_t)a);
 FW_DIAG(FollowingRenderDebug.policy=FollowingRenderDebug.before=FollowingRenderDebug.after=0);
 if(system&&camera&&a&&player&&a!=player&&a->system==player->system){
  b=billboard(system,a);p=billboard(system,player);
  if(b){
   original=(FwrPose){b->position,b->sx,b->sy};
   adjusted=original;
   if(p)playerOriginal=(FwrPose){p->position,p->sx,p->sy};
   if(p&&b!=p){
    /* Both quads use this native scene and light object. Custom follower
     * descriptors can select a different light bank than the player. Mirror
     * only the player's light mask for this submission, never its alpha,
     * polygon ID, or actor-owned presentation flags. */
    originalFlags=b->flags;
    b->flags=(b->flags&~FWR_LIGHT_MASK)|(p->flags&FWR_LIGHT_MASK);
    lightingChanged=b->flags!=originalFlags;
   }
   /* The descriptor Y offset also moves the game's attached shadow. Apply the
    * appearance offset only to this actor quad during synchronous submission;
    * effects and the following pass see the untouched native position. */
   /* Facing up needs two pixels less correction for the artwork than for the
    * shadow; the latter is already moved through native control Z. */
   int delta=sprite_y-(int8_t)a->descriptor[14]-(a->face==0?FWR_NORTH_ART_Y:0);
   int64_t y=(int64_t)adjusted.position.y+(int64_t)delta*4096;
   if(delta&&y>=INT32_MIN&&y<=INT32_MAX){adjusted.position.y=(int32_t)y;changed=1;}
   FwrCamera cam={*(FwPoint*)((uint8_t*)camera+32),*(FwPoint*)((uint8_t*)camera+56),U32(camera,0)};
#ifdef FW_STOCK
   FwrPose baseline=adjusted;
#endif
   if(p&&b!=p){
    FwrPose corrected;
    FwPoint world={a->world.x,a->world.y,a->world.z},pw={player->world.x,player->world.y,player->world.z};
    unsigned flags=(a->descriptor[7]==2?FWR_LARGE:0)|(a->face==0?FWR_NORTH:0);
    applied=fwr_correct(&world,&pw,&adjusted,&p->position,&cam,flags,&corrected,&result);
    if(applied){adjusted=corrected;changed=1;}
    FW_DIAG(FollowingRenderDebug.size=a->descriptor[7]);FW_DIAG(FollowingRenderDebug.applied=applied);
    FW_DIAG(FollowingRenderDebug.policy=result.policy);FW_DIAG(FollowingRenderDebug.before=result.before);FW_DIAG(FollowingRenderDebug.after=result.after);
    FW_DIAG(FollowingRenderDebug.axis=result.axis);FW_DIAG(FollowingRenderDebug.native=original.position);
    FW_DIAG(FollowingRenderDebug.nativeSX=original.sx);
   }
   if((a->moveflags&0x4000u)&&!(a->moveflags&0x8000u)){
    /* The native shadow is submitted in the later effect pass. Some lowered
     * Pokémon quads sit behind its ground plane and are darkened by it. Move
     * only the submitted quad along the camera ray; keep the shadow, screen
     * pixels, logical position, and later effect pass where they are. */
    FwPoint ground={a->world.x,a->world.y,
                    a->world.z+(int8_t)a->dimensions[4]*4096};
    FwrPose corrected;
    if(fwr_above_shadow(&adjusted,&ground,&cam,&corrected)){
     adjusted=corrected;changed=1;
    }
   }
#ifdef FW_STOCK
   FwrPose bounded;
   if(fwr_cap_advance(&baseline,&adjusted,&cam,prop_advance_limit(a,&baseline,&cam),&bounded)){
    adjusted=bounded;changed=1;
   }
#endif
   if(p&&result.policy==-1&&near_player(a,player)){
    /* The shadow clearance runs after the ordinary player/follower ordering
     * decision. It can pull a trailing sprite past the player regardless of
     * the player's facing. Advance only the submitted player quad so the
     * follower remains above its shadow and both screen poses stay fixed. */
    FwrPose corrected;
    int32_t finalDepth=result.after;
    int32_t limit=player_advance_limit(system,p,b,result.axis);
#ifdef FW_STOCK
    int32_t furniture=prop_advance_limit(player,&playerOriginal,&cam);
    if(furniture<limit)limit=furniture;
#endif
    if(fwr_player_in_front(&adjusted,&playerOriginal,&cam,result.axis,FWR_BACK_MARGIN,limit,&corrected,&finalDepth)){
     p->position=corrected.position;p->sx=(int16_t)corrected.sx;p->sy=(int16_t)corrected.sy;
     playerChanged=1;
    }
    FW_DIAG(FollowingRenderDebug.after=finalDepth);
   }
   FW_DIAG(FollowingRenderDebug.submitted=adjusted.position);
   FW_DIAG(FollowingRenderDebug.submittedSX=adjusted.sx);
   effectPose.world=a->world;
   effectPose.native=(Vec){original.position.x,original.position.y,original.position.z};
   effectPose.resource=*(uint16_t*)(a->descriptor+16);
   effectPose.submitted=(FwrEffectPose){
    .position={adjusted.position.x,adjusted.position.y,adjusted.position.z},
    .sx=(int16_t)adjusted.sx,.sy=(int16_t)adjusted.sy};
   effectPose.actor=a;
   if(p){effectPose.player=player;effectPose.playerWorld=player->world;
    effectPose.playerSubmitted=(FwrEffectPose){{p->position.x,p->position.y,p->position.z},p->sx,p->sy};}
   if(changed){b->position=adjusted.position;b->sx=(int16_t)adjusted.sx;b->sy=(int16_t)adjusted.sy;}
  }
 }
 CALL(0x0204f685,void(*)(void*,void*,void*))(system,camera,light);
 /* Drawing consumes the quad synchronously. Never leave a correction for the
  * next frame, another camera, native effects, save data, or the movement trail. */
 if(changed){b->position=original.position;b->sx=(int16_t)original.sx;b->sy=(int16_t)original.sy;}
 if(lightingChanged)b->flags=originalFlags;
 if(playerChanged){p->position=playerOriginal.position;p->sx=(int16_t)playerOriginal.sx;p->sy=(int16_t)playerOriginal.sy;}
}
