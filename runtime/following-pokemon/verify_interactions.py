"""Execute the final packaged interaction DLL on ARM946 with native-service spies.
This checks controller/ABI/resource ownership; it is not a game-emulator test.
"""
from verify_packaged import *
from unicorn import UC_HOOK_CODE
import collections,json,os,ndspy.narc,zlib
CYCLES=int(os.environ.get("FOLLOWING_TEST_CYCLES","100"))
NATIVE_BEHAVIOR=os.environ.get("FOLLOWING_NATIVE_BEHAVIOR")=="1"
DLL=PACKAGE_BUILD/f'PokewebFollowingField{MODULE_SUFFIX}.dll';ELF=PACKAGE_BUILD/f'PokewebFollowingField{MODULE_SUFFIX}.elf'
code,bss,syms,rels,funcs,_=audit(DLL,ELF)
BASE=0x02300000;STOP=0x02008000;STACK=0x023f0000
uc=Uc(UC_ARCH_ARM,UC_MODE_THUMB);uc.ctl_set_cpu_model(UC_CPU_ARM_946);uc.mem_map(0x02000000,0x400000)
loaded=relocate(DLL,BASE,load_dependencies(uc))
uc.mem_write(BASE,bytes(loaded))
# Resolve exported state by the exact RPM hash table; functions retain text offsets.
raw=DLL.read_bytes();get=lambda o:struct.unpack_from('<I',raw,o)[0]
h=get(8);info=h+get(h+8);sym=h+get(info+4);first,count=struct.unpack_from('<HH',raw,sym+8);hashat=h+get(sym+16)
exports={get(hashat+i*4):BASE+syms[first+i][2] for i in range(count)}
def addr(name):
 if name in funcs:return BASE+funcs[name][0]
 hash=0x811c9dc5
 for c in name:hash=((hash^ord(c))*16777619)&0xffffffff
 return exports[hash]
def put(p,v):uc.mem_write(p,struct.pack('<I',v&0xffffffff))
def u32(p):return struct.unpack('<I',uc.mem_read(p,4))[0]
def half(p,v):uc.mem_write(p,struct.pack('<H',v))
def cstr(p):return bytes(uc.mem_read(p,100)).split(b'\0')[0].decode()
def call(name,args=()):
 args=list(args)
 for reg,value in zip([UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3],args+[0]*4):uc.reg_write(reg,value)
 for i,reg in enumerate(range(UC_ARM_REG_R4,UC_ARM_REG_R11+1)):uc.reg_write(reg,0x12340000+i)
 for i,v in enumerate(args[4:]):put(STACK+i*4,v)
 uc.reg_write(UC_ARM_REG_SP,STACK);uc.reg_write(UC_ARM_REG_LR,STOP|1)
 try:uc.emu_start((addr(name) if isinstance(name,str) else name)|1,STOP,count=2000000)
 except Exception:
  print("CPU failure",name,"PC",hex(uc.reg_read(UC_ARM_REG_PC)),"SP",hex(uc.reg_read(UC_ARM_REG_SP)),"r0-r3",[hex(uc.reg_read(x)) for x in range(UC_ARM_REG_R0,UC_ARM_REG_R3+1)]);raise
 assert uc.reg_read(UC_ARM_REG_PC)==STOP,(name,'did not return',hex(uc.reg_read(UC_ARM_REG_PC)))
 assert uc.reg_read(UC_ARM_REG_SP)==STACK
 for i,reg in enumerate(range(UC_ARM_REG_R4,UC_ARM_REG_R11+1)):assert uc.reg_read(reg)==0x12340000+i,(name,'callee saved')
 return uc.reg_read(UC_ARM_REG_R0)
F=0x02200000;P=0x02203000;A=P+0x100;SYS=P+0x200;FIELD=0x02204000;GAME=0x02205000;SNAP=0x02206000;BG=0x02207000;EVENT=0x02208000;STRING=EVENT+0x100;FOREIGN=EVENT+0x200
scene=0x02209000;bill=scene+0x100;mat=scene+0x200;bl=scene+0x300;fieldbl=scene+0x400;indices=scene+0x500
GAMEDATA=0x0220a000;PARTY=GAMEDATA+0x100;BAG=GAMEDATA+0x200;MON=GAMEDATA+0x300;BLOCK_C=MON+0x48;SAVE_OPTIONS=GAMEDATA+0x600
def gift_archive(bounds=None):
 name=[*map(ord,'Master Ball'),0xffff];message=[0xfff0,*map(ord,' found a '),0xfff3,ord('!'),0xffff]
 stride=36 if bounds is not None else 28
 member=bytearray(16+stride+(len(name)+len(message))*2);name_at=16+stride;text_at=name_at+len(name)*2
 struct.pack_into('<IHHI',member,0,0x49545746,2 if bounds is not None else 1,1,len(member))
 struct.pack_into('<HHHBBBBBBBBIHIHH',member,16,427,151,1,0,255,255,0,0,0,0,1,name_at,len(name),text_at,len(message),0)
 if bounds is not None:
  struct.pack_into("<H4h",member,42,15,*bounds)
 for at,words in ((name_at,name),(text_at,message)):
  for i,word in enumerate(words):struct.pack_into('<H',member,at+i*2,word)
 struct.pack_into('<I',member,12,zlib.crc32(member[16:])&0xffffffff)
 narc=ndspy.narc.NARC();narc.files=[bytes(member)];return narc.save()
def context_archive(before=0,after=0,abi=2,bounds=None):
 words=[0xfff0,*map(ord,' likes this place.'),0xffff]
 stride=28 if bounds is not None else 20;start=16+stride
 if bounds is not None:abi=3
 member=bytearray(start+2*len(words))
 struct.pack_into('<IHHI',member,0,0x44435746,abi,1,len(member))
 struct.pack_into('<HH8BIHBB',member,16,427,0,255,255,0,0,0,0,100,before,start,len(words),after,15 if bounds is not None else 0)
 if bounds is not None:struct.pack_into("<4h",member,36,*bounds)
 for i,word in enumerate(words):struct.pack_into('<H',member,start+i*2,word)
 struct.pack_into('<I',member,12,zlib.crc32(member[16:])&0xffffffff)
 narc=ndspy.narc.NARC();narc.files=[bytes(member)];return narc.save()
assets={"rom:/following/interactions.bin":(HERE.parents[1]/'src/assets/following/interactions.bin').read_bytes(),"rom:/following/emotes.narc":(HERE.parents[1]/'src/assets/following/interaction-emotes.narc').read_bytes(),"rom:/following/contextual-items.narc":gift_archive()}
files={};calls=[];alloc=[];frees=[];held=pressed=0;free_bytes=131072;provider=0;controller=0;blocked=0;fail='';resource_counter=0;emote_draws=0;print_done=1;close_done=1
conversation_buffers={}
buffer_slots=(0x02280000,0x02282000)
buffer_requests=[]
native_addresses={0x02006254,0x02070ca8,0x02070ecc,0x02070dec,0x02070e6c,0x02070de0,0x0203a2d4,0x02180578,0x02195728,0x0219a9d0,0x0219aacc,0x0215e4f0,0x02016cb4,0x02016d08,0x02167098,0x02194b88,0x02194f18,0x0215e8e4,0x02194d8c,0x0215e150,0x021676fc,0x0219a5d8,0x0203df4c,0x0203df28,0x02005cbc,0x020069f4,0x02006b5c,0x021804d0,0x02180500,0x0204855c,0x02048590,0x02048640,0x021887d8,0x02188814,0x02188834,0x02188858,0x021888c4,0x02188a08,0x020493f0,0x02049430,0x02049560,0x0204e598,0x0204e55c,0x0204ebdc,0x0218151c,0x02181aa0,0x02017354,0x0201735c,0x0201fe24,0x0201ff34,0x0201cd24,0x0201ccc4,0x0201ccec,0x0201eef0,0x02008238,0x02008268}
bag_adds=[]
native_addresses.add(0x02008ddc) # SaveData_GetConfig for the Options Off bit.
native_addresses.add(0x0204964c) # Optional CPU texture data for bubble bounds.
native_addresses.update((0x02039dc8,0x02039fbc,0x0203a278))
terrain_attr=0
grass_entries=[]
shoal_entries=[]
terrain_queries=[]
def native(u,pc,size,user):
 global resource_counter,emote_draws
 if pc not in native_addresses:return
 # Scene tests use this same native free routine for retail event work.
 if pc==0x0203a278 and u.reg_read(UC_ARM_REG_R0) not in buffer_slots:return
 assert u.reg_read(UC_ARM_REG_SP)%8==0,hex(pc)
 r=[u.reg_read(x) for x in [UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3]];r0,r1,r2,r3=r;calls.append((pc,*r));result=1
 if pc==0x02194b88 and os.environ.get('FOLLOWING_PROFILE','stock')=='stock':
  raise AssertionError('Stock synthetic actor must not call native movement-context tile dispatcher')
 if pc==0x02194f18:result=scene
 if pc==0x0215e8e4:
  terrain_queries.append((r0,struct.unpack('<iii',u.mem_read(r1,12))))
  put(r2,terrain_attr)
  result=int(terrain_attr!=0)
 if pc==0x02194d8c:
  grass_entries.append((r0,r1))
  result=0
 if pc==0x0215e150 and r0==A:
  terrain=struct.unpack('<H',u.mem_read(r1+10,2))[0]
  effect_controller=struct.unpack('<I',u.mem_read(r1+20,4))[0]
  shoal_entries.append((r0,terrain,effect_controller))
  put(r0+4,(u32(r0+4)&~0x40000)|(0x40000 if terrain==0x17 else 0))
  result=0
 if pc==0x021676fc and r0==A:
  put(r0+4,(u32(r0+4)&~0x40000)|(0x40000 if r1 else 0))
  result=0
 if pc==0x02070ecc:
  path=cstr(r1);result=int(path in assets and fail!='data');files[r0]=[path,0]
 if pc==0x02070dec:result=len(assets[files[r0][0]])
 if pc==0x02070e6c:
  path,off=files[r0];content=assets[path][off:off+r2];u.mem_write(r1,content);files[r0][1]+=len(content);result=len(content)
  if fail=='short-data' and path=='rom:/following/interactions.bin':result-=1
 if pc==0x0203a2d4:result=free_bytes
 if pc==0x02039fbc:
  assert r0==4
  result=0 if fail=='fragmented' else free_bytes
 if pc==0x02039dc8:
  assert r0==4 and 48<=r1<=8192
  buffer_requests.append(r1)
  result=0
  if fail!='buffer':
   result=next(address for address in buffer_slots if address not in conversation_buffers)
   conversation_buffers[result]=r1
   alloc.append(('conversation buffer',result))
 if pc==0x0203a278:
  size=conversation_buffers.pop(r0)
  u.mem_write(r0,bytes([0xA5])*size)
  frees.append(('conversation buffer',r0))
 if pc==0x02008ddc:result=SAVE_OPTIONS
 if pc==0x02017354:assert r0==GAMEDATA;result=BAG
 if pc==0x0201735c:result=PARTY if r0==GAMEDATA else 0
 if pc==0x0201fe24:result=1 if r0==PARTY else 0
 if pc==0x0201ff34:result=MON if r0==PARTY and r1==0 else 0
 if pc==0x0201cd24:
  result={0:123,7:456,5:151,0x6f:0,0x4c:0}.get(r1,0) if r0==MON and r2==0 else 0
 if pc==0x0201ccc4:result=1
 if pc==0x0201ccec:result=1
 if pc==0x0201eef0:assert r2==2;result=BLOCK_C if r0==MON else r0+0x48
 if pc==0x02008238:assert r0==BAG and r1==1 and r2==1 and r3==4;result=int(fail!='bag-full')
 if pc==0x02008268:assert r0==BAG and r1==1 and r2==1 and r3==4;bag_adds.append((r1,r2));result=int(fail!='bag-add')
 if pc==0x02180578:result=controller
 if pc==0x0219aacc:
  direction=struct.unpack('<H',u.mem_read(P+24,2))[0];x,z=10,10
  if direction<2:z+=-1 if direction==0 else 1
  else:x+=-1 if direction==2 else 1
  half(r1,x);half(r2,0);half(r3,z)
 if pc in (0x0215e4f0,0x02195728):result=blocked
 if pc==0x0219a9d0:
  x,y,z=struct.unpack('<iii',u.mem_read(P+68,12));dx,dz={0:(0,-65536),1:(0,65536),2:(-65536,0),3:(65536,0)}[r1]
  if controller==2:dx,dz=-dz,dx
  u.mem_write(r2,struct.pack('<iii',x+dx,y,z+dz))
 if pc==0x02016cb4:
  assert r0==GAME and r1==0 and r3==4
  result=0 if fail=='event' else EVENT
  if result:u.mem_write(EVENT,struct.pack('<5I',0,r2,0,EVENT+0x20,GAME));alloc.append(('event',EVENT))
 if pc==0x02016d08:frees.append(('event',r0))
 if pc==0x02167098:half(r0+24,r1)
 if pc==0x0203df4c:result=held
 if pc==0x0203df28:result=pressed
 if pc==0x02005cbc:result=int(fail=='sound')
 if pc==0x020069f4:assert r0==struct.unpack("<H",u.mem_read(SNAP,2))[0] and r1==0;result=2
 if pc==0x02006b5c:assert r0==2 and r1==(-2143&0xffffffff)
 if pc==0x021804d0:result=0 if fail=='bg' else BG
 if pc==0x02180500:result=11
 if pc==0x0204855c:
  result=0 if fail=='string' else STRING
  if result:alloc.append(('string',result))
 if pc==0x02048590:frees.append(('string',r0))
 if pc==0x02048640:
  text=struct.unpack('<192H',u.mem_read(r1,384));assert 0xffff in text;assert 0xfff0 not in text[:text.index(65535)];u.mem_write(r0,bytes(u.mem_read(r1,(text.index(65535)+1)*2)))
 if pc==0x021887d8:
  assert r0==BG and r1==1 and r3==STRING;result=0 if fail=='window' else BG+0xf4
  if result:alloc.append(('window',result));put(result+8,BG+0x200)
 if pc==0x021888c4:result=print_done
 if pc==0x02188834:
  result=close_done
  if result:frees.append(('window',r0));put(r0+8,0)
 if pc==0x02188858:frees.append(('window',r0));put(r0+8,0)
 if pc==0x020493f0:
  assert cstr(r0)=='rom:/following/emotes.narc' and r1<14
  resource_counter+=1;result=0 if fail=='emote' else 0x02220000+(resource_counter%100)*0x100
  if result:alloc.append(('resource',result))
 if pc==0x02049430:frees.append(('resource',r0))
 if pc==0x0204964c:result=0 # Exercise the safe full-frame fallback here.
 if pc==0x0204e598:assert r1==0 and r2==0x22 and r3==32 and u32(u.reg_read(UC_ARM_REG_SP))==32
 if pc==0x0204e55c:put(r0+32,0 if fail=='vram' else 1);put(r0+36,1)
 if pc==0x0204ebdc:
  actor=u32(r0+8);flags=struct.unpack('<H',u.mem_read(actor+24,2))[0]
  assert flags&0x0200 and flags&0xf000==0x1000,'Emote lost visibility or map lighting'
  assert not flags&0x0c00,'Emote must not inherit the follower texture mirror'
  assert struct.unpack('<2h',u.mem_read(actor+18,4))==(8192,8192),'32px emote was drawn at half size'
  emote_draws+=1
 if pc in (0x0218151c,0x02181aa0):result=provider
 u.reg_write(UC_ARM_REG_R0,result);u.reg_write(UC_ARM_REG_PC,u.reg_read(UC_ARM_REG_LR))
uc.hook_add(UC_HOOK_CODE,native)
def setup(direction=0,species=25,zone=0,reset_mon=True):
 global held,pressed
 if NATIVE_BEHAVIOR:call('fwn_route_reset',[addr('nativeRoute')])
 assert not call('fwt_active')
 held=pressed=0;call('fwt_poll_input')
 uc.mem_write(F,bytes(1856));put(F,2);put(F+20,1);put(F+24,A)
 uc.mem_write(P,bytes(0x300));put(P,1|8192);put(P+148,P+0x600);put(A,1|128|256|32768);put(P+136,SYS);put(A+136,SYS);put(A+140,addr('fwfield_moves'));half(P+24,direction)
 x,z=10*65536,10*65536;ax=x+(-65536 if direction==2 else 65536 if direction==3 else 0);az=z+(-65536 if direction==0 else 65536 if direction==1 else 0)
 uc.mem_write(P+60,struct.pack('<hhh',10,0,10));uc.mem_write(P+68,struct.pack('<iii',x,0,z));uc.mem_write(A+68,struct.pack('<iii',ax,0,az));uc.mem_write(A+60,struct.pack('<hhh',ax//65536,0,az//65536))
 for i,(sx,sz) in enumerate([(ax,az),(x,z)]):uc.mem_write(F+52+i*28,struct.pack('<iiiIIHHBBH',sx,0,sz,1,1,0,0,0,3,1))
 half(F+52+64*28+6,2);put(FIELD+8,GAMEDATA);put(FIELD+0x94,P+0x400);put(FIELD+0x148,0);put(GAME+0x18,0)
 uc.mem_write(SNAP,struct.pack('<H4BHH2xIIIH4B12H9H2h',species,0,0,0,0,100,100,123,456,0,zone,100,direction^1,0,0,*([ord('P'),ord('i'),ord('k'),ord('a')]+[65535]*8),*([ord('U')]+[65535]*8),-32768,32767))
 if reset_mon:uc.mem_write(MON,bytes(0x100));put(MON,123);half(MON+4,2)
 put(BG+0x15c,BG+0x200);put(BG+0xfc,0)
 put(SYS+0x28,fieldbl);put(fieldbl+4,bl);put(bl+4,scene);put(bl+0x18,indices);half(bl+0x1c,1);put(indices,0)
 put(scene+4,mat);put(scene+8,bill);half(scene+12,1);half(scene+14,1)
 uc.mem_write(bill,bytes(28));held=pressed=1
 return bytes(uc.mem_read(A+68,12)),bytes(uc.mem_read(F+52,64*28+8))
def begin():
 before=sum(pc==0x02006254 and r0==1351 for pc,r0,*_ in calls)
 event=call('fwt_begin',[F,P,A,FIELD,GAME,SNAP])
 after=sum(pc==0x02006254 and r0==1351 for pc,r0,*_ in calls)
 assert after-before==int(bool(event)),('dialogue start sound',event,before,after)
 if event:put(GAME+0x18,event)
 return event
talk_debug=exports.get(symbol_hash("FollowingTalkDebug"))
def stage():
 assert talk_debug is not None, "Run the stage trace checks with FOLLOWING_DIAGNOSTICS=1"
 return u32(talk_debug+12)
def continue_input(frame):
 # Release builds exercise the same native scheduler with periodic taps.
 return int(frame%3==0 and (talk_debug is None or stage()==6))
def tick():
 global held,pressed
 done=call(u32(EVENT+4),[EVENT,EVENT+8,EVENT+0x20])
 if done:put(GAME+0x18,0);frees.append(('event',EVENT))
 return done
def balanced():
 assert not conversation_buffers
 assert collections.Counter(alloc)==collections.Counter(frees),(collections.Counter(alloc)-collections.Counter(frees),collections.Counter(frees)-collections.Counter(alloc))
if talk_debug is not None:
 # Actual branch veneers forward native providers and leave retail event priority intact.
 provider=FOREIGN
 for name,args in [('THUMB_BRANCH_LINK_36_0x021818bc',[GAME,FIELD,SNAP,SNAP+4]),('THUMB_BRANCH_LINK_36_0x02181a6c',[GAME,FIELD])]:assert call(name,args)==FOREIGN
 provider=0
 # A matching one-time gift must use Field::GameData for both Party and Bag
 # adapters, set the per-Pokemon claim bit, and then fall through on repetition.
 setup(0,151,427);fail='bag-full';assert begin()==EVENT
 gift_debug=addr('FollowingGiftDebug');assert u32(gift_debug+36)==0 and not bag_adds and not (struct.unpack('<H',uc.mem_read(BLOCK_C+0x1e,2))[0]&1)
 call('fwt_cancel');balanced();fail=''
 setup(0,151,427);fail='bag-add';assert begin()==EVENT
 assert u32(gift_debug+36)==0 and bag_adds==[(1,1)] and not (struct.unpack('<H',uc.mem_read(BLOCK_C+0x1e,2))[0]&1)
 call('fwt_cancel');balanced();fail='';bag_adds.clear()
 setup(0,151,427);assert begin()==EVENT
 gift_values=[u32(gift_debug+i*4) for i in range(12)];assert gift_values[5]==1 and gift_values[7]==1 and gift_values[9]==1,gift_values
 assert bag_adds==[(1,1)] and (struct.unpack('<H',uc.mem_read(BLOCK_C+0x1e,2))[0]&1)
 call('fwt_cancel');balanced();setup(0,151,427,False);assert begin()==EVENT
 assert bag_adds==[(1,1)] and u32(gift_debug+24)&1 and not u32(gift_debug+28)
 call('fwt_cancel');balanced()
 for direction in range(4):
  setup(direction);assert call('fwt_reach',[F,P,A,FIELD])==1
  blocked=1;assert not call('fwt_reach',[F,P,A,FIELD]);blocked=0
  put(A+72,65536);assert not call('fwt_reach',[F,P,A,FIELD]);put(A+72,0)
 # Purrloin: after a north-to-west turn the follower is one tile east and
 # six units south, still facing north. The old one-third-tile corridor
 # rejected it. Reach follows the native target tile, not opaque sprite width.
 # Exercise all 16 independent player/follower facings, both lateral signs,
 # small/default/authored gaps, and the exact half-tile edge after an L bend.
 cross_facing_cases=0
 for direction in range(4):
  for follower_face in range(4):
   for sign in (-1,1):
    for side_gap in (0,8,12):
     for sideways in (6,8):
      setup(direction);half(A+24,follower_face)
      uc.mem_write(F+1852,bytes([side_gap]*4))
      # Keep both signs of the exact edge inside the native target grid cell.
      x=z=10*65536+(8 if sign<0 else 7)*4096
      dx,dz={0:(0,-65536),1:(0,65536),2:(-65536,0),3:(65536,0)}[direction]
      cx,cz=x+dx,z+dz
      ax,az=(cx+sign*sideways*4096,cz) if direction<2 else (cx,cz+sign*sideways*4096)
      uc.mem_write(P+68,struct.pack('<iii',x,0,z));uc.mem_write(A+68,struct.pack('<iii',ax,0,az))
      uc.mem_write(A+60,struct.pack('<hhh',ax//65536,0,az//65536))
      for i,(sx,sz) in enumerate(((ax,az),(cx,cz),(x,z))):
       uc.mem_write(F+52+i*28,struct.pack('<iiiIIHHBBH',sx,0,sz,1,1,0,0,follower_face,3,1))
      half(F+1850,3)
      assert call('fwt_reach',[F,P,A,FIELD])==1,(direction,follower_face,sign,side_gap,sideways)
      blocked=1;assert not call('fwt_reach',[F,P,A,FIELD]);blocked=0
      put(A+72,9*4096);assert not call('fwt_reach',[F,P,A,FIELD]);put(A+72,0)
      # An unrelated cell, a detached trail or an excessive sideways offset
      # must remain rejected even with a large authored forward gap.
      half(A+60,30);assert not call('fwt_reach',[F,P,A,FIELD]);half(A+60,ax//65536)
      put(F+52+12,2);assert not call('fwt_reach',[F,P,A,FIELD]);put(F+52+12,1)
      if direction<2:
       put(F+52+28,cx+sign*9*4096);assert not call('fwt_reach',[F,P,A,FIELD]);put(F+52+28,cx)
       put(A+68,cx+sign*9*4096)
      else:
       put(F+52+28+8,cz+sign*9*4096);assert not call('fwt_reach',[F,P,A,FIELD]);put(F+52+28+8,cz)
       put(A+76,cz+sign*9*4096)
      assert not call('fwt_reach',[F,P,A,FIELD])
      cross_facing_cases+=1
 # Wider lateral gap stays talkable from either side without relaxing walls,
 # elevation, native adjacent tiles, or straight connected-trail requirements.
 for direction in (2,3):
  for side_gap in (6,12):
   setup(direction);uc.mem_write(F+50,b'\6');uc.mem_write(F+1852,bytes((0,0,side_gap,side_gap)));sign=-1 if direction==2 else 1
   for gap in (16+side_gap,17+side_gap):
    x,z=10*65536+32768,10*65536+32768;ax=x+sign*gap*4096
    uc.mem_write(P+68,struct.pack('<iii',x,0,z));uc.mem_write(A+68,struct.pack('<iii',ax,0,z))
    uc.mem_write(A+60,struct.pack('<hhh',ax//65536,0,z//65536))
    for i,sx in enumerate((ax,x)):uc.mem_write(F+52+i*28,struct.pack('<iiiIIHHBBH',sx,0,z,1,1,0,0,0,3,1))
    assert call('fwt_reach',[F,P,A,FIELD])==1
    blocked=1;assert not call('fwt_reach',[F,P,A,FIELD]);blocked=0
   put(A+68,x+sign*(18+side_gap)*4096);assert bool(call('fwt_reach',[F,P,A,FIELD])) == NATIVE_BEHAVIOR
 if NATIVE_BEHAVIOR:
  for direction in range(4):
   setup(direction);uc.mem_write(F+1852,bytes((20,20,20,20)))
   cx=cz=10*65536+32768;dx=(-1 if direction==2 else 1 if direction==3 else 0)*36*4096;dz=(-1 if direction==0 else 1 if direction==1 else 0)*36*4096
   uc.mem_write(P+68,struct.pack('<3i',cx,0,cz));uc.mem_write(A+68,struct.pack('<3i',cx+dx,0,cz+dz));uc.mem_write(A+60,struct.pack('<3h',(cx+dx)//65536,0,(cz+dz)//65536))
   for i,(sx,sz) in enumerate(((cx+dx,cz+dz),(cx,cz))):uc.mem_write(F+52+i*28,struct.pack('<iiiIIHHBBH',sx,0,sz,1,1,0,0,direction,3,1))
   assert call('fwt_reach',[F,P,A,FIELD])==1,('native large gap',direction)
   blocked=1;assert not call('fwt_reach',[F,P,A,FIELD]);blocked=0
 # toofar.mln: the side-gap registry row is 4+6=10; the west-facing follower
 # world actor is 28 units away, one beyond the talk box, though the drawn art
 # is two units nearer. Clamp the actor and art together before native reach.
 setup(2);uc.mem_write(F+1852,bytes((0,0,10,10)))
 x,z=10*65536,10*65536;ax=x-28*4096
 uc.mem_write(P+68,struct.pack('<iii',x,0,z));uc.mem_write(A+68,struct.pack('<iii',ax,0,z))
 uc.mem_write(A+60,struct.pack('<hhh',ax//65536,0,z//65536))
 for i,sx in enumerate((ax,x)):
  uc.mem_write(F+52+i*28,struct.pack('<iiiIIHHBBH',sx,0,z,1,1,0,0,0,3,1))
 assert bool(call('fwt_reach',[F,P,A,FIELD])) == NATIVE_BEHAVIOR
 pose=SNAP+0x400;visual=pose+0x10
 uc.mem_write(pose,struct.pack('<3i',ax,0,z));uc.mem_write(visual,struct.pack('<3i',8192,6144,-8192))
 assert call('fw_clamp_dialogue_pose',[pose,P+68,visual,2,10])==1
 fixed=struct.unpack('<3i',uc.mem_read(pose,12));assert fixed[0]==x-27*4096
 uc.mem_write(A+68,struct.pack('<3i',*fixed))
 assert call('fwt_reach',[F,P,A,FIELD])==1
 blocked=1;assert not call('fwt_reach',[F,P,A,FIELD]);blocked=0
 # Legacy builds cap the live actor while following. Native candidates only
 # admit a bounded temporary probe during interaction and never move the actor.
 if NATIVE_BEHAVIOR:
  setup(2);uc.mem_write(F+1852,bytes((0,0,10,10)))
  uc.mem_write(P+68,struct.pack('<3i',x,0,z));uc.mem_write(A+68,struct.pack('<3i',ax,0,z))
  uc.mem_write(A+80,struct.pack('<3i',8192,6144,-8192));uc.mem_write(A+60,struct.pack('<3h',ax//65536,0,z//65536))
  for i,sx in enumerate((ax,x)):uc.mem_write(F+52+i*28,struct.pack('<iiiIIHHBBH',sx,0,z,1,1,0,0,0,3,1))
  before=bytes(uc.mem_read(A,256));assert call('fwt_reach',[F,P,A,FIELD])==1
  assert bytes(uc.mem_read(A,256))==before
  blocked=1;assert not call('fwt_reach',[F,P,A,FIELD]);blocked=0
 else:
  # The installed actor callback must apply that cap while the player stands
  # still, moving the native actor and its billboard anchor together. Reuse the
  # same saved-frame geometry and a stationary two-sample route.
  setup(2);uc.mem_write(F+1852,bytes((0,0,10,10)))
  uc.mem_write(P+68,struct.pack('<3i',x,0,z))
  uc.mem_write(A+68,struct.pack('<3i',ax,0,z))
  uc.mem_write(A+80,struct.pack('<3i',8192,6144,-8192))
  uc.mem_write(A+60,struct.pack('<3h',ax//65536,0,z//65536))
  for i,sx in enumerate((ax,x)):
   uc.mem_write(F+52+i*28,struct.pack('<iiiIIHHBBH',sx,0,z,1,1,0,0,0,3,1))
  owner=addr('fwfield_owner');follower=addr('fwfield_follower')
  put(owner,SYS);put(addr('fwfield_player'),P);put(addr('fwfield_generation'),1)
  uc.mem_write(follower,bytes(uc.mem_read(F,1856)))
  assert not call('fwt_reach',[follower,P,A,FIELD])
  call('move',[A]);assert u32(A+68)==x-27*4096
  assert u32(A+80)==8192 and u32(A+68)+u32(A+80)==x-25*4096
  assert call('fwt_reach',[follower,P,A,FIELD])==1
  call('move',[A]);assert u32(A+68)==x-27*4096
  put(owner,0);put(addr('fwfield_player'),0)

 owner=addr('fwfield_owner');follower=addr('fwfield_follower')
 # The new toofar.mln has only eight extra units, so the old >8-only second
 # grid-cell rule rejected it even after the coarse distance clamp.
 setup(2);uc.mem_write(F+1852,bytes((0,0,8,8)))
 uc.mem_write(P+68,struct.pack('<iii',x+32768,0,z))
 ax=x+32768-28*4096
 uc.mem_write(A+68,struct.pack('<iii',ax,0,z));uc.mem_write(A+80,struct.pack('<iii',8192,0,-8192))
 uc.mem_write(A+60,struct.pack('<hhh',ax//65536,0,z//65536))
 for i,sx in enumerate((ax,x+32768)):
  uc.mem_write(F+52+i*28,struct.pack('<iiiIIHHBBH',sx,0,z,1,1,0,0,0,3,1))
 put(owner,SYS);put(addr('fwfield_player'),P);put(addr('fwfield_generation'),1)
 uc.mem_write(follower,bytes(uc.mem_read(F,1856)))
 if NATIVE_BEHAVIOR:
  before=bytes(uc.mem_read(A,256));assert call('fwt_reach',[follower,P,A,FIELD])==1
  assert bytes(uc.mem_read(A,256))==before
 else:
  assert not call('fwt_reach',[follower,P,A,FIELD])
  call('move',[A]);assert u32(A+68)==x+32768-25*4096
 assert call('fwt_reach',[follower,P,A,FIELD])==1
 blocked=1;assert not call('fwt_reach',[follower,P,A,FIELD]);blocked=0
 put(owner,0);put(addr('fwfield_player'),0)
 # Native candidates admit the same bounded temporary forward probe vertically.
 setup(0);put(A+76,10*65536-22*4096)
 assert bool(call('fwt_reach',[F,P,A,FIELD])) == NATIVE_BEHAVIOR
 put(A+76,10*65536-50*4096);assert not call('fwt_reach',[F,P,A,FIELD])
 # Rail keys rotated 90 degrees relative to world compass still address the follower.
 setup(0);controller=2
 uc.mem_write(A+68,struct.pack('<iii',11*65536,0,10*65536))
 uc.mem_write(F+52,struct.pack('<iii',11*65536,0,10*65536))
 assert call('fwt_reach',[F,P,A,FIELD])==1
 blocked=3;assert not call('fwt_reach',[F,P,A,FIELD]);blocked=0
 assert begin();assert struct.unpack('<H',uc.mem_read(A+24,2))[0]==2;call('fwt_cancel');balanced();controller=0
 # Exercise both frames of all seven private resources, without changing native material data.
 setup();half(bill+24,0x1600);half(bill+18,8192);half(bill+20,8192)
 uc.mem_write(0x02210000+32,struct.pack('<3i',0,200*4096,140*4096));uc.mem_write(0x02210000+56,bytes(12))
 shared=bytes(uc.mem_read(mat,40))+bytes(uc.mem_read(bill,28))
 for member in range(0,14,2):
  assert call('fwfx_emote_begin',[A,member])
  for frame in (0,1,0,1):call('fwfx_emote_frame',[A,frame]);call('fwfx_draw',[0x02210000,0x02211000])
  call('fwfx_emote_end');balanced()
 assert emote_draws==28,emote_draws
 assert bytes(uc.mem_read(mat,40))+bytes(uc.mem_read(bill,28))==shared
 # 100 complete simulated conversations; input must be released before dismissal.
 visited=set();reactions=set()
 for i in range(CYCLES):
  world,trail=setup(i%4,([25,649,650,722,810,1023] if os.environ.get("FOLLOWING_PROFILE")=="white2upgrade" else [25,649])[i%(6 if os.environ.get("FOLLOWING_PROFILE")=="white2upgrade" else 2)]);controller=i%2;assert begin()==EVENT
  assert call('fwt_owns',[FIELD]);assert not begin()
  reactions.add(u32(addr('FollowingTalkDebug')+16))
  for frame in range(2000):
   if stage()==6:held=pressed=1 if frame%3==0 else 0
   else:held=pressed=0
   done=tick();visited.add(stage())
   if done:break
  else:raise AssertionError('stuck controller')
  assert not call('fwt_active');assert u32(F)==2
  held=pressed=1;assert not begin();call('fwt_poll_input');assert not begin()
  assert bytes(uc.mem_read(A+68,12))==world and bytes(uc.mem_read(F+52,64*28+8))==trail
  assert bytes(uc.mem_read(A+80,12))==bytes(12);balanced()
 assert visited==set(range(9)),visited
 # Cancel during each observed stage, including nested foreign event, reused actor, generation and fade.
 for target in range(9):
  for interruption in ('cancel','nested','actor','generation','fade'):
   setup();assert begin()
   for frame in range(2000):
    held=pressed=1 if stage()==6 and frame%3==0 else 0
    if stage()==target:break
    if tick():setup();assert begin()
   else:raise AssertionError(('stage not reached',target))
   if interruption=='nested':put(FOREIGN,EVENT);put(GAME+0x18,FOREIGN)
   if interruption=='actor':put(A+140,0)
   if interruption=='generation':put(F+20,2)
   if interruption=='fade':put(FIELD+0x148,1);assert tick()
   else:call('fwt_cancel')
   assert not call('fwt_active')
   if interruption=='nested':assert u32(GAME+0x18)==FOREIGN and u32(FOREIGN)==0
   call('fwt_cancel');balanced()
 # Native close failing to complete is bounded and cleaned up once.
 setup();assert begin();close_done=0
 for frame in range(2000):
  held=pressed=1 if stage()==6 and frame%3==0 else 0
  if tick():break
 else:raise AssertionError('close timeout stuck')
 close_done=1;balanced()
 # Allocation/message failures cancel; unavailable emotes/cry are optional.
 for failure in ('event','bg','string','window','emote','vram','sound'):
  setup();fail=failure
  event=begin()
  if event:
   for frame in range(2000):
    held=pressed=1 if stage()==6 and frame%3==0 else 0
    if tick():break
   else:raise AssertionError(('failure stuck',failure))
  assert not call('fwt_active');balanced();fail=''
 # Custom motions use the ordinary bounded controller on both sides of text.
 # Observe the native window/cry order, not just which step IDs were decoded.
 context_path='rom:/following/contextual-dialogues.narc'
 for before,after,abi in [(0,0,1),(0,0,2),(2,0,2),(0,2,2)]+[(i,i,2) for i in range(1,13)]:
  assets[context_path]=context_archive(before,after,abi)
  world,trail=setup(0,25,427);start=len(calls);assert begin()==EVENT
  assert u32(addr('FollowingTalkDebug')+16)==0x8000
  for frame in range(500):
   held=pressed=1 if stage()==6 and frame%3==0 else 0
   if tick():break
  else:raise AssertionError(('custom animation stuck',before,after))
  observed=calls[start:];opens=[i for i,c in enumerate(observed) if c[0]==0x021887d8]
  closes=[i for i,c in enumerate(observed) if c[0]==0x02188834]
  cries=[i for i,c in enumerate(observed) if c[0]==0x020069f4]
  assert len(opens)==len(closes)==1 and len(cries)==bool(before)+bool(after),(before,after,opens,closes,cries)
  if before:assert cries[0]<opens[0]
  if after:assert cries[-1]>closes[0]
  assert bytes(uc.mem_read(A+68,12))==world and bytes(uc.mem_read(F+52,64*28+8))==trail
  assert bytes(uc.mem_read(A+80,12))==bytes(12);assert not call('fwt_active');balanced()
 # Prefix and suffix cancellation must restore offsets and release only our event.
 for suffix in (False,True):
  for interruption in ('cancel','fade','nested','message-failure','busy-cry'):
   assets[context_path]=context_archive(2,2);setup(0,25,427);start=len(calls);assert begin()
   if interruption=='busy-cry':fail='sound'
   for frame in range(500):
    held=pressed=1 if stage()==6 and frame%3==0 else 0
    tick()
    opened=any(c[0]==0x021887d8 for c in calls[start:])
    closed=any(c[0]==0x02188834 for c in calls[start:])
    if stage()==1 and (closed if suffix else not opened):break
   else:raise AssertionError(('custom motion stage not reached',suffix,interruption))
   if interruption=='fade':put(FIELD+0x148,1);assert tick()
   elif interruption=='nested':put(FOREIGN,EVENT);put(GAME+0x18,FOREIGN);call('fwt_cancel');assert u32(GAME+0x18)==FOREIGN and u32(FOREIGN)==0
   elif interruption in ('message-failure','busy-cry'):
    fail='window' if interruption=='message-failure' else 'sound'
    for frame in range(500):
     held=pressed=1 if stage()==6 and frame%3==0 else 0
     if tick():break
    else:raise AssertionError('Custom error path stuck')
   else:call('fwt_cancel')
   fail='';assert not call('fwt_active');assert bytes(uc.mem_read(A+80,12))==bytes(12);balanced()
 # Ground-bound species suppress the jump but keep the original cry gate.
 assets[context_path]=context_archive(2,2)
 for species in (50,51):
  world,trail=setup(0,species,427);assert begin()
  for frame in range(500):
   held=pressed=1 if stage()==6 and frame%3==0 else 0
   done=tick();assert struct.unpack('<i',uc.mem_read(A+84,4))[0]==0
   if done:break
  else:raise AssertionError('Ground-bound custom motion stuck')
  balanced()
 # Unsupported/corrupt context data falls back to ordinary reactions.
 assets[context_path]=context_archive(13,0);setup(0,25,427);assert begin()
 assert u32(addr('FollowingTalkDebug')+16)!=0x8000;call('fwt_cancel');balanced()
 assets.pop(context_path)
 print('Context animations passed: every motion before/after text, legacy text-only, exact window/cry order, grounded hop suppression, prefix/suffix cancellation and safe fallback; native services mocked.')
 # Inclusive bounds use the player's current matrix tile, never follower pose,
 # elevation or stale selection snapshot. The follower is deliberately outside.
 context_path='rom:/following/contextual-dialogues.narc';item_path='rom:/following/contextual-items.narc'
 original_items=assets[item_path];bounds=(-2,0,714,716);bound_cases=0
 for isgift in (False,True):
  assets[item_path]=gift_archive(bounds) if isgift else original_items
  if not isgift:assets[context_path]=context_archive(2,12,bounds=bounds)
  for direction in range(4):
   for x,y in ((-2,714),(-2,716),(0,714),(0,716),(-1,715),(-3,715),(1,715),(-1,713),(-1,717)):
    setup(direction,151 if isgift else 25,427)
    uc.mem_write(P+60,struct.pack('<3h',x,99,y))
    # World pose stays within dialogue reach; logical coordinates drive bounds.
    bag_adds.clear();assert begin()==EVENT
    expected=-2<=x<=0 and 714<=y<=716;selected=u32(addr('FollowingTalkDebug')+16)
    assert (selected== (0x4000 if isgift else 0x8000))==expected,(isgift,direction,x,y,selected)
    assert bag_adds==([(1,1)] if expected and isgift else [])
    assert bool(struct.unpack('<H',uc.mem_read(BLOCK_C+0x1e,2))[0]&1)==(expected and isgift)
    if not isgift and direction==0 and (x,y)==(-2,714):
     for frame in range(500):
      held=pressed=1 if stage()==6 and frame%3==0 else 0
      if tick():break
     else:raise AssertionError('Bounded prefix/text/suffix conversation stuck')
    else:call('fwt_cancel')
    balanced();bound_cases+=1
  if isgift:
   setup(0,151,427);uc.mem_write(P+60,struct.pack('<3h',-1,0,715));bag_adds.clear();assert begin()==EVENT;call('fwt_cancel');balanced()
   setup(0,151,427,False);uc.mem_write(P+60,struct.pack('<3h',-1,0,715));assert begin()==EVENT
   assert u32(addr('FollowingTalkDebug')+16)!=0x4000 and bag_adds==[(1,1)];call('fwt_cancel');balanced()
  assets.pop(context_path,None)
 assets[item_path]=original_items
 print(f'Tile-bound interactions passed: {bound_cases} player/follower coordinate and inclusive edge/outside cases, four facings, matrix Y distinct from elevation, bounded animations and unchanged one-time gift claims; native services mocked.')
 call('fwt_unload');setup();fail='data';assert not begin();balanced()
 if NATIVE_BEHAVIOR:
  for failure in ('buffer','fragmented','short-data'):
   setup();fail=failure;assert not begin();balanced()
  fail='';setup(0,151,427);buffer_requests.clear();assert begin()==EVENT
  assert buffer_requests==[len(assets['rom:/following/interactions.bin']),len(assets[item_path])]
  assert len(conversation_buffers)==2
  call('fwt_unload');balanced()
  call('fwt_unload');balanced()
 print(f'Packaged interaction checks passed: ABI, priority veneers, four-direction reach, {cross_facing_cases} independent-facing corner cases and safety rejections, {len(reactions)} randomly selected rules, {CYCLES} simulated conversations, all 9 interruption stages, nested event ownership and resource failures. Native services mocked; no DS game run.')
elif __name__ == '__main__':
 raise SystemExit('Point FOLLOWING_BUILD_DIR at a build made with FOLLOWING_DIAGNOSTICS=1 to verify interaction traces.')

if '--state' in sys.argv:
 from verify_terrain_state import state_ram,state_follower,BASE as RAM_BASE
 path=Path(sys.argv[sys.argv.index('--state')+1]);_,ram=state_ram(path)
 debug=ram.find(b'FWDG');actor,player=struct.unpack_from('<II',ram,debug+32)
 field=struct.unpack_from('<I',ram,debug+56)[0];sidecar=state_follower(ram)
 cpu=Uc(UC_ARCH_ARM,UC_MODE_THUMB);cpu.mem_map(RAM_BASE,0x1000000);cpu.mem_write(RAM_BASE,ram);cpu.mem_map(0x04000000,0x100000)
 newbase=0x02c00000;cpu.mem_write(newbase,bytes(relocate(DLL,newbase,{symbol_hash('FollowingCoreAPI'):STOP,symbol_hash('FollowingEventsAPI'):STOP})))
 scratch=0x023ef000;stack=0x023ef800;pose=scratch+1860;art=pose+12
 cpu.mem_write(scratch,ram[sidecar-RAM_BASE:sidecar-RAM_BASE+1856])
 def captured_call(name,args):
  cpu.reg_write(UC_ARM_REG_SP,stack);cpu.reg_write(UC_ARM_REG_LR,STOP|1)
  for reg,value in zip((UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3),args):cpu.reg_write(reg,value)
  for i,value in enumerate(args[4:]):cpu.mem_write(stack+i*4,struct.pack('<I',value))
  cpu.emu_start((newbase+funcs[name][0])|1,STOP,count=500000)
  assert cpu.reg_read(UC_ARM_REG_PC)==STOP,name
  return cpu.reg_read(UC_ARM_REG_R0)
 assert not captured_call('fwt_reach',[scratch,player,actor,field]),'Captured state did not reproduce the reach failure'
 face=struct.unpack_from('<H',ram,player-RAM_BASE+24)[0];gap=ram[sidecar-RAM_BASE+1852+face]
 cpu.mem_write(pose,ram[actor-RAM_BASE+68:actor-RAM_BASE+80])
 offsets=struct.unpack_from('<6i',ram,actor-RAM_BASE+80)
 cpu.mem_write(art,struct.pack('<3i',*(offsets[i]+offsets[i+3] for i in range(3))))
 assert captured_call('fw_clamp_dialogue_pose',[pose,player+68,art,face,gap])==1
 fixed=struct.unpack('<3i',cpu.mem_read(pose,12));cpu.mem_write(actor+68,struct.pack('<3i',*fixed))
 cpu.mem_write(actor+60,struct.pack('<3h',*(v//65536 for v in fixed)))
 assert captured_call('fwt_reach',[scratch,player,actor,field])==1,'Native grid/terrain still rejected the clamped follower'
 print(f'Isolated dialogue state check passed: gap {gap}, logical and visual pose clamped, captured native grid/terrain checks accept dialogue. No field frame or emulator was run.')
