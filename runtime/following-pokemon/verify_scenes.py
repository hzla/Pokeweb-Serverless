"""Packaged resident/field modules on ARM946, with pinned native event/VM code.

Native UI/rendering/heap services are spies. This is not a DS emulator run.
"""
import verify_conversation_return as r
from verify_packaged import *
from unicorn import UC_HOOK_CODE
import collections,csv,json,ndspy.narc
h=r.h;uc=h.uc
h.SYS=0x0220a000 # Separate the actor system from the expanded four-actor pool.
ov=r.rom.loadArm9Overlays([12])[12];uc.mem_write(ov.ramAddress,bytes(ov.data))
EVENTS=PACKAGE_BUILD/f'PokewebFollowingEvents{MODULE_SUFFIX}.dll';EBASE=0x022c0000
ex=load_dependencies(uc,EBASE,0x022d0000)
install_hooks(uc,PACKAGE_BUILD/f'PokewebFollowingCore{MODULE_SUFFIX}.dll',0x022d0000,ex)
install_hooks(uc,EVENTS,EBASE,ex)
install_hooks(uc,h.DLL,h.BASE,ex)
NPC=h.A+256;ENTITY=0x0220b000;VM=0x0220c000;ENV=VM+0x100;PARAM=VM+0x200;WORK=VM+0x300;PROGRAM=VM+0x400
EXT=VM+0x500;CHECK=VM+0x600;VEC=VM+0x700;RAIL=VM+0x800;MAN=VM+0x900
observed=[];callback_result=0;checks=[];rail_curve=False;rail_broken=False;own_free=False
policy=json.loads((HERE/'event-policy.json').read_text())
with (HERE/'script-command-review.csv').open(newline='') as audit_file:
 audit=list(csv.DictReader(audit_file))
assert len(audit)==0x2f3 and all(int(row['opcode'],16)==index for index,row in enumerate(audit))
assert {int(row['opcode'],16) for row in audit if row['decision'].startswith('allow-')}=={entry['opcode'] for entry in policy['commands']}
policy_segments=r.rom.loadArm9Overlays([12,27,33,36])
command_table=policy_segments[12]
game_code=bytes(r.rom.idCode)
if game_code==b'IREO':
 from black2_port import port_address as command_address
elif game_code==b'IRDI':
 from italy_port import port_address as command_address
else:
 command_address=lambda address:address
for row in audit:
 if row['decision']=='unused-null-slot':
  ptr=struct.unpack_from('<I',command_table.data,0x0216b578-command_table.ramAddress+4*int(row['opcode'],16))[0]
  assert ptr==0,('unused command slot',row['opcode'])
for entry in policy['commands']:
 ptr=struct.unpack_from('<I',command_table.data,0x0216b578-command_table.ramAddress+4*entry['opcode'])[0]
 assert ptr==command_address(entry['handler']),('command pointer',entry['opcode'])
 if game_code==b'IRDO':
  segment=policy_segments[int(entry['segment'])]
  signature=bytes.fromhex(entry['expectedHex'])
  at=(ptr&~1)-segment.ramAddress
  assert bytes(segment.data[at:at+len(signature)])==signature,('command bytes',entry['opcode'])
finisher_entries=struct.unpack('<15I',uc.mem_read(0x0216b53c,60))
finisher_indices={address&~1:index for index,address in enumerate(finisher_entries) if address}
finisher_calls=[];finisher_wait=False
h.native_addresses.discard(0x02016d08)
r.native.discard(0x02166980)
def reg(index):return uc.reg_read([UC_ARM_REG_R0,UC_ARM_REG_R1,UC_ARM_REG_R2,UC_ARM_REG_R3][index])
def ret(value=0):uc.reg_write(UC_ARM_REG_R0,value);uc.reg_write(UC_ARM_REG_PC,uc.reg_read(UC_ARM_REG_LR))
def pop_return(regs):
 sp=uc.reg_read(UC_ARM_REG_SP)
 values=struct.unpack('<'+'I'*(len(regs)+1),uc.mem_read(sp,4*(len(regs)+1)))
 for dst,value in zip(regs,values):uc.reg_write(dst,value)
 uc.reg_write(UC_ARM_REG_SP,sp+4*len(values));uc.reg_write(UC_ARM_REG_PC,values[-1])
def native(u,pc,size,user):
 global callback_result
 if pc in (0x02153820,0x021a7490,0x021a82fc,0x021a83d4,0x021aea38,0x021aea60,0x0203a278,0x02167aac,CHECK,0x021b0acc,0x021b0af8,0x021b0a14,0x02154184,0x021538c0) or pc in finisher_indices:
  assert u.reg_read(UC_ARM_REG_SP)%8==0,hex(pc)
 if pc in finisher_indices:
  index=finisher_indices[pc];finisher_calls.append((index,h.u32(h.F+24)))
  assert reg(1)==reg(0)+12
  if finisher_wait and h.u32(reg(1))==0:h.put(reg(1),1);ret(0)
  else:ret(1)
 elif pc==0x02154184:
  assert reg(0)==ENV;prepare_cleanup(h.u32(0x0216e680));ret(h.FOREIGN)
 elif pc==0x021538c0:
  assert reg(0)==WORK and reg(1)==h.FOREIGN
  h.put(h.GAME+0x18,h.FOREIGN);ret()
 elif pc in (0x02153820,0x021a7490,0x021a82fc,0x021a83d4,0x021aea38,0x021aea60):
  observed.append(('callback',reg(0),h.u32(h.F+24),h.u32(h.F)))
  assert reg(1)==reg(0)+8 and reg(2)==h.u32(reg(0)+12)
  ret(callback_result)
 elif pc==0x0203a278:
  observed.append(('free',reg(0)))
  if own_free and reg(0)==h.EVENT:h.frees.append(('event',h.EVENT))
  ret()
 elif pc==0x02166988:
  actor=u.reg_read(UC_ARM_REG_R4);r.deletes.append(actor);h.put(actor,0)
  pop_return([UC_ARM_REG_R4])
 elif pc==0x02167c14:
  actor=reg(0);pos=u.reg_read(UC_ARM_REG_R4);observed.append(('position',actor,h.u32(h.F+24)))
  uc.mem_write(actor+68,bytes(uc.mem_read(pos,12)))
  pop_return([UC_ARM_REG_R4,UC_ARM_REG_R5,UC_ARM_REG_R6])
 elif pc==0x02167aac:
  observed.append(('allocate',reg(0),h.u32(h.F+24)))
  ret(h.A if not h.u32(h.A)&1 else NPC+256)
 elif pc==CHECK:checks.append(reg(1));ret(1)
 elif pc==0x02008008:observed.append(('unknown-child',h.u32(h.F+24)));ret(37)
 elif pc==0x02038bf4:
  observed.append(('recent-activity',reg(0),h.u32(h.F+24)));ret()
 # Rail prediction executes an actual private native cursor layout, with the
 # curve evaluator isolated here. In-game curve/connection acceptance remains
 # in S11; no stock-map geometry or camera is synthesized by this fixture.
 elif pc==0x021b0acc:
  assert reg(0)!=RAIL and reg(1)==0
  uc.mem_write(reg(0)+44,b'\1');uc.mem_write(reg(0)+45,b'\0');h.half(reg(0)+46,reg(2));ret(1)
 elif pc==0x021b0af8:
  p=reg(0);n=uc.mem_read(p+45,1)[0]+1;uc.mem_write(p+45,bytes([n]));uc.mem_write(p+44,bytes([int(n<16 or rail_broken)]))
  x,y,z=struct.unpack('<iii',uc.mem_read(RAIL+56,12));key=struct.unpack('<H',uc.mem_read(p+46,2))[0]
  dx,dz={1:(0,-4096),2:(4096,0),3:(0,4096),4:(-4096,0)}[key]
  if rail_curve:dx,dz=0,4096 # actual path differs from world compass
  uc.mem_write(p+56,struct.pack('<iii',x+n*dx,y,z+n*dz));ret()
 elif pc==0x021b0a14:uc.mem_write(reg(1),bytes(uc.mem_read(reg(0)+56,12)));ret()
 elif pc==0x0215e908:h.put(reg(2),h.u32(reg(0)+72));ret(1)
uc.hook_add(UC_HOOK_CODE,native)
debug=h.exports.get(symbol_hash('FollowingSceneDebug'))
def setup():
 global callback_result,rail_curve,rail_broken,finisher_wait
 callback_result=0;rail_curve=rail_broken=finisher_wait=False;r.setup();h.call('fws_detach');h.put(0x0216e680,0)
 h.half(h.SYS+4,4);h.put(NPC,3);h.put(NPC+136,h.SYS);h.half(h.A+8,0xf0);h.half(NPC+8,5)
 h.put(NPC+256,0);h.put(NPC+140,0);h.put(NPC+4,0);uc.mem_write(NPC+124,b'\1\1');h.put(NPC+148,0)
 uc.mem_write(h.A+124,b'\1\1');h.half(h.A+60,10);h.half(h.A+64,9)
 uc.mem_write(h.A+68,struct.pack('<iii',10*65536+32768,0,9*65536+32768))
 h.put(h.GAME+0x18,0);uc.mem_write(h.GAME+0x35,b'\0');h.put(h.P+4,0)
 h.put(h.addr('fwfield_eventsReady'),h.call('fws_attach',[h.SYS,h.F,1,h.addr('scene_recall')|1]));h.call('fws_set_player',[h.P])
 uc.mem_write(ENTITY,bytes(36));h.half(ENTITY,5);h.half(ENTITY+2,1);h.half(ENTITY+28,20);h.half(ENTITY+30,20)
 uc.mem_write(VM,bytes(0x1000));h.put(VM+4,0x0216b578);h.put(VM+8,0x2f3);h.put(VM+0x2c,ENV)
 h.put(ENV+0x20,PARAM);h.put(PARAM,WORK);h.put(PARAM+4,h.GAME);h.put(PARAM+12,h.SYS);h.put(WORK+20,h.EVENT)
 return bytes(uc.mem_read(h.F+52,64*28+8)),bytes(uc.mem_read(h.A+24,2)),bytes(uc.mem_read(h.A+68,12))
def event(pointer=h.EVENT,callback=0x02153821,parent=0):
 uc.mem_write(pointer,struct.pack('<5I',parent,callback,0,pointer+32,h.GAME));h.put(h.GAME+0x18,pointer)
 h.call(0x02016a88,[h.GAME]);h.call(0x02016cf8,[pointer])
def opcode(code,vm=VM):
 h.put(vm+32,PROGRAM);uc.mem_write(PROGRAM,struct.pack('<H',code))
 result=h.call(ex[symbol_hash('FollowingEventOpcode')],[vm]);assert result==code and h.u32(vm+32)==PROGRAM+2
def actor_pos(x,z,y=0):
 uc.mem_write(NPC+68,struct.pack('<iii',x*65536+32768,y*65536,z*65536+32768));uc.mem_write(NPC+60,struct.pack('<hhh',x,y,z))
def kept(snapshot):
 assert h.u32(h.F+24)==h.A and h.u32(h.A)&1 and not h.u32(h.A)&4
 assert (bytes(uc.mem_read(h.F+52,64*28+8)),bytes(uc.mem_read(h.A+24,2)),bytes(uc.mem_read(h.A+68,12)))==snapshot
def recalled(reason):
 assert h.u32(h.F+24)==0 and not h.u32(h.A)&1,reason
 if debug is not None:
  assert h.u32(debug+16)==reason,(reason,h.u32(debug+16))
 assert h.call('fws_poll')==2
def finish():
 h.call(0x02016d08,[h.EVENT]);h.put(h.GAME+0x18,0)
 assert h.call('fws_poll') in (1,2) # completion-frame cache still owns pause
 assert uc.mem_read(h.GAME+0x35,1)==b'\1'
 h.call(0x02016a88,[h.GAME]);assert h.call('fws_poll')==4
def prepare_cleanup(mask):
 h.put(0x0216e680,mask)
 uc.mem_write(h.FOREIGN,struct.pack('<5I',h.EVENT,0x02154135,0,h.FOREIGN+32,h.GAME))
 uc.mem_write(h.FOREIGN+32,struct.pack('<6I',h.GAME,ENV,WORK,0,0,15))
def cleanup(mask):
 prepare_cleanup(mask);h.put(h.GAME+0x18,h.FOREIGN)
 return h.call(0x02016cf8,[h.FOREIGN])
def cleanup_return():
 h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,h.EVENT)

# Trashcan/static-furniture scripts record a recent Join Avenue activity. Run
# the real VM fetch and exact native command handler: one operand, zero return,
# no child event, preserved follower and trail. The data update is a spy here;
# its complete native implementation is pinned in the binary contract.
snapshot=setup();event();opcode(0x2c5);kept(snapshot)
uc.mem_write(PROGRAM+2,struct.pack('<H',11));before=len(observed)
assert h.call(0x021c7874,[VM,ENV])==0
assert h.u32(VM+32)==PROGRAM+4 and observed[before:]==[('recent-activity',11,h.A)]
kept(snapshot);finish();kept(snapshot)

# Route 1's entry scripts 8/9 read Memory Link flag zero before updating script
# variables. Execute the pinned US handler and its real flag-bit reader. Only
# save ownership and VM operand/result plumbing are isolated from the game.
LINK=VM+0xb00;SAVE=VM+0xc00;RESULT=VM+0xd00
def memory_link_spy(u,pc,size,user):
 if pc==0x02017934:ret(SAVE)
 elif pc in (0x02154950,0x02154928):
  assert reg(0)==VM and reg(1)==ENV
  cursor=h.u32(VM+32);operand=struct.unpack('<H',uc.mem_read(cursor,2))[0]
  h.put(VM+32,cursor+2)
  if pc==0x02154950:ret(operand)
  else:assert operand==0x8020;ret(RESULT)
memory_link_hook=uc.hook_add(UC_HOOK_CODE,memory_link_spy)
for script in (8,9):
 for flag in (0,1):
  snapshot=setup();h.half(WORK+4,script);event();opcode(0x2b2);kept(snapshot)
  uc.mem_write(LINK,bytes(0x80));uc.mem_write(LINK+0x48,bytes([flag]));h.put(SAVE+0x68,LINK)
  uc.mem_write(PROGRAM+2,struct.pack('<HH',0,0x8020));before=bytes(uc.mem_read(LINK,0x80))
  assert h.call(0x0216a990,[VM,ENV])==0
  assert h.u32(VM+32)==PROGRAM+6 and struct.unpack('<H',uc.mem_read(RESULT,2))[0]==flag
  assert bytes(uc.mem_read(LINK,0x80))==before;kept(snapshot);finish();kept(snapshot)
uc.hook_del(memory_link_hook)
print('Route 1 Memory Link query passed: entry scripts 8/9, both flag results, native reader, no save or actor mutation.')

# Real menu callback identity, replacement event, and stale/recycled address.
# UI services are spies; actual packaged guards execute before every callback.
SAFE_UI={0x0215a8b4,0x0218b1a8,0x0217993c,0x02179a28,0x02179ac4,0x02019654,0x0201958c,0x0201937c,0x02019400,0x02019478}
def ui_spy(u,pc,size,user):
 if pc in SAFE_UI:ret(37)
uc.hook_add(UC_HOOK_CODE,ui_spy)
def ui_event(pointer,callback,parent=0):
 uc.mem_write(pointer+32,struct.pack('<4I',h.GAME,h.GAME,h.FIELD,h.FIELD))
 if callback==0x0215a8b5:h.put(pointer+40,h.GAME)
 if callback in (0x0217993d,0x02179a29,0x02179ac5):h.put(pointer+36,h.FIELD)
 event(pointer,callback,parent)
for cycle in range(h.CYCLES):
 snap=setup();ui_event(h.EVENT,0x0215a8b5);h.call('fws_mark_menu',[h.EVENT]);kept(snap)
 assert h.u32(h.A)&16 # A retained external menu freezes the current idle pose.
 h.call(0x02016d08,[h.EVENT]);ui_event(h.FOREIGN,0x0218b1a9);kept(snap)
 h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,0);h.call('fws_poll');h.call(0x02016a88,[h.GAME]);r.field_frame();kept(snap);assert not h.u32(h.A)&16
# A freed menu's pointer cannot confer permission on a different event.
ui_event(h.EVENT,0x0215a8b5);h.call('fws_mark_menu',[h.EVENT]);h.call(0x02016d08,[h.EVENT])
event(h.EVENT,0x02008009);recalled(2)

# cry.mln records reason 2 on PVPlay's native child callback, even though
# opcode AB itself is safe. PVPlayEx uses the same work and callback layout.
# Only the child of that live script VM qualifies.
for cycle in range(h.CYCLES):
 snap=setup();event();
 for sound in (0x98,0x9b,0x9e,0x9f,0xa0,0xa1,0xa2,0xa3,0xa4,0xa5,
               0xa6,0xa7,0xa8,0xa9,0xaa,0xab,0xac,0x23a):opcode(sound)
 uc.mem_write(h.FOREIGN+32,struct.pack('<HHII',278,0,0,ENV))
 event(h.FOREIGN,0x021a7491,h.EVENT);kept(snap)
 h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,h.EVENT)
 finish();kept(snap)
setup();event();opcode(0xab)
uc.mem_write(h.FOREIGN+32,struct.pack('<HHII',278,0,0,ENV+4))
event(h.FOREIGN,0x021a7491,h.EVENT);recalled(2)
setup();event();opcode(0xab)
uc.mem_write(h.FOREIGN+32,struct.pack('<HHII',278,0,0,ENV))
event(h.FOREIGN,0x021a7491);recalled(2)
setup();event();opcode(0xab)
uc.mem_write(h.FOREIGN+32,struct.pack('<HHII',278,0,0,ENV))
event(h.FOREIGN,0x02008009,h.EVENT);recalled(2)

# All pure audio commands were already admitted at the opcode layer. Execute
# every native music/fanfare constructor and callback too: their child event
# used to trip the separate callback guard. Audio mixing/heap allocation are
# spies; real callback phases, waiting, forwarding and scene guards execute.
if game_code==b'IRDO' and os.environ.get('FOLLOWING_PROFILE','stock')=='stock':
 audio_policy=json.loads((HERE/'audio-event-policy.json').read_text())
 pure_audio=tuple(audio_policy['pureAudioOpcodes'])
 assert all(h.call('fws_safe_opcode',[code]) for code in pure_audio)
 for entry in audio_policy['events']:
  for pointer,key in ((entry['callback'],'callbackExpectedHex'),(entry['constructor'],'constructorExpectedHex')):
   expected=bytes.fromhex(entry[key]);assert bytes(uc.mem_read(pointer&~1,len(expected)))==expected
 AUDIO_FIELDWORK=0x0220f000;AUDIO_CONTEXT=0x0220f400
 audio_active=False;audio_running=0;audio_created=[];audio_controls=[]
 def audio_native(u,pc,size,user):
  if not audio_active:return
  if pc==0x02016cb4:
   assert (reg(0),reg(1),reg(3))==(h.GAME,0,16)
   audio_created.append(reg(2))
   uc.mem_write(h.FOREIGN,struct.pack('<5I',h.u32(h.GAME+0x18),reg(2),0,h.FOREIGN+32,h.GAME))
   uc.mem_write(h.FOREIGN+32,bytes(16));ret(h.FOREIGN)
  elif pc==0x0202eca8:
   assert reg(0)==AUDIO_CONTEXT
   audio_controls.append((reg(1),reg(2),reg(3),h.u32(h.F+24)));ret()
  elif pc==0x0202ec68:
   assert reg(0)==AUDIO_CONTEXT;ret(audio_running)
 uc.hook_add(UC_HOOK_CODE,audio_native)
 h.native_addresses.discard(0x02016cb4)
 expect_recall=os.environ.get('FOLLOWING_AUDIO_EXPECT_RECALL')=='1'
 audio_cases=0
 for entry in audio_policy['events']:
  for root in (False,True):
   snap=setup()
   if not root:event();opcode(entry['opcodes'][0])
   h.put(h.GAME+0x1c,AUDIO_FIELDWORK);h.put(AUDIO_FIELDWORK+0x1b4,AUDIO_CONTEXT)
   audio_active=True;before=len(audio_created);controls=len(audio_controls)
   args=[h.GAME,1401,6,0] if entry['name']=='change-map' else [h.GAME,1401,6]
   assert h.call(entry['constructor'],args)==h.FOREIGN
   assert audio_created[before:]==[entry['callback']] and h.u32(h.FOREIGN+36)==AUDIO_CONTEXT
   h.put(h.GAME+0x18,h.FOREIGN);h.call(0x02016a88,[h.GAME]);h.call('fws_poll')
   if expect_recall:
    recalled(2);assert len(audio_controls)==controls
   else:
    kept(snap);audio_running=1
    done=h.call(0x02016cf8,[h.FOREIGN]);kept(snap)
    if not done and entry['name'] in ('push','pop','play','play-ex','play-push'):
     assert h.call(0x02016cf8,[h.FOREIGN])==0;kept(snap)
    if not done:
     audio_running=0
     for _ in range(4):
      done=h.call(0x02016cf8,[h.FOREIGN]);kept(snap)
      if done:break
     assert done
    assert len(audio_controls)>controls and all(v[3]==h.A for v in audio_controls[controls:])
    h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,0 if root else h.EVENT)
    if root:
     uc.mem_write(h.GAME+0x35,b'\0');assert h.call('fws_poll')==4;kept(snap)
    else:finish();kept(snap)
   audio_cases+=1;audio_active=False
 h.native_addresses.add(0x02016cb4)
 # A known audio address cannot borrow another game's sound work or hide
 # an unrelated ancestor event. These are ownership failures, not audio use.
 for bad in ('sound','work','game','parent'):
  snap=setup();event();h.put(h.GAME+0x1c,AUDIO_FIELDWORK);h.put(AUDIO_FIELDWORK+0x1b4,AUDIO_CONTEXT)
  h.put(h.FOREIGN+36,AUDIO_CONTEXT+4 if bad=='sound' else AUDIO_CONTEXT)
  if bad=='parent':h.put(h.EVENT+4,0x02008009)
  uc.mem_write(h.FOREIGN,struct.pack('<5I',h.EVENT,0x0202fa9d,0,0 if bad=='work' else h.FOREIGN+32,0 if bad=='game' else h.GAME))
  h.put(h.GAME+0x18,h.FOREIGN);h.call('fws_poll');recalled(2)
 print(f'Audio checks passed: {len(pure_audio)} pure audio opcodes, {audio_cases} native constructor/callback root/child cases; '+
       ('old callback recalls reproduced.' if expect_recall else 'waiting, completion, sound forwarding and retained actor/pose/trail; ownership rejection intact.'))

# Exact US PC opcodes; 12D/12E/12F no longer receive PC exceptions.
# 14C is harmless user-work cleanup, but must not preserve a PC pose.
snap=setup();event();opcode(0x14c);kept(snap);assert not h.call('fws_take_restore',[VEC])
for old in (0x12d,0x12e,0x12f):
 snap=setup();event();opcode(old);recalled(1)
for cycle in range(h.CYCLES):
 snap=setup();event();opcode(0xea);opcode(0x130)
 ui_event(h.FOREIGN,0x0217993d,h.EVENT);kept(snap)
 h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,h.EVENT)
 opcode(0x1a4);h.put(h.FIELD+0x148,1);r.field_frame();kept(snap)
 opcode(0x1a7);opcode(0x14f);ui_event(h.FOREIGN,0x02019655,h.EVENT);kept(snap)
 h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,h.EVENT)
 opcode(0x131);ui_event(h.FOREIGN,0x02179a29,h.EVENT);kept(snap)
 h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,h.EVENT)
 opcode(0x1a3);h.put(h.FIELD+0x148,0);opcode(0x1a7);opcode(0x132)
 ui_event(h.FOREIGN,0x02179ac5,h.EVENT);kept(snap)
 h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,h.EVENT);finish();kept(snap)
# Unrelated child, forced movement, and non-PC fades remain conservative.
for code in (0x1a3,0x1a4,0x1a7):
 setup();event();opcode(code);recalled(1)
setup();event();opcode(0x130);event(h.FOREIGN,0x02008009,h.EVENT);recalled(2)

# Repel continuation starts with a native field-work wrapper, then script
# 10144 opens a yes/no child. Ordinary dialogue uses the same native prompt
# callback. Both choices keep the follower; only Repel's spray command remains
# limited to its verified script.
repel_bank=ndspy.narc.NARC(r.rom.getFileByName('a/0/5/6')).files[1248]
assert h.u32(0x0216b578+0x2c2*4)==0x021ae685 # Pinned native Repel-use handler.
assert struct.unpack_from('<H',repel_bank,0x78)[0]==0x1f
assert 0x7f+struct.unpack_from('<i',repel_bank,0x7b)[0]==0x93 # No skips item use.
assert struct.unpack_from('<H',repel_bank,0x7f)[0]==0x2c2 # Yes consumes another Repel.
assert struct.unpack_from('<H',repel_bank,0x83)[0]==0x4c # Player name.
assert struct.unpack_from('<H',repel_bank,0x86)[0]==0x4d # Item name.
for choice in (0,1):
 snap=setup();h.put(h.GAME+0x1c,h.FIELD);h.put(h.EVENT+32,h.GAME);h.put(h.EVENT+40,h.FIELD)
 event(h.EVENT,0x02019479);kept(snap);assert h.call('fws_poll')==1
 h.call(0x02016d08,[h.EVENT]);h.put(h.GAME+0x18,0)
 event();h.put(h.EVENT+32,WORK);h.half(WORK+4,10144)
 opcode(0x116);opcode(0x47);kept(snap)
 h.put(VEC+16,WORK);h.put(h.FOREIGN+32,VEC)
 event(h.FOREIGN,0x021a82fd,h.EVENT);kept(snap)
 h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,h.EVENT)
 if choice:
  opcode(0x2c2);opcode(0x4c);opcode(0x4d);kept(snap)
 opcode(0x30);opcode(0x2f);kept(snap)
 finish();kept(snap)
setup();h.put(h.GAME+0x1c,h.FIELD);h.put(h.EVENT+32,h.GAME);h.put(h.EVENT+40,0)
event(h.EVENT,0x02019479);recalled(2)
snap=setup();event();h.put(h.EVENT+32,WORK);h.half(WORK+4,10130);opcode(0x116);kept(snap)
setup();event();h.put(h.EVENT+32,WORK);h.half(WORK+4,10130);opcode(0x2c2);recalled(1)
snap=setup();event();h.put(h.EVENT+32,WORK);h.half(WORK+4,10130);opcode(0x47)
h.put(VEC+16,WORK);h.put(h.FOREIGN+32,VEC)
event(h.FOREIGN,0x021a82fd,h.EVENT);kept(snap)
h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,h.EVENT);finish();kept(snap)
snap=setup();event();h.put(h.EVENT+32,WORK);h.half(WORK+4,16);opcode(0x47)
h.put(VEC+16,WORK);h.put(h.FOREIGN+32,VEC)
event(h.FOREIGN,0x021a82fd,h.EVENT);kept(snap)
h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,h.EVENT);finish();kept(snap)
# The same callback cannot borrow permission from a mismatched prompt or a
# script work object that is no longer owned by the live supervisor.
setup();event();h.put(h.EVENT+32,WORK);h.half(WORK+4,16);opcode(0x47)
h.put(VEC+16,WORK+4);h.put(h.FOREIGN+32,VEC)
event(h.FOREIGN,0x021a82fd,h.EVENT);recalled(2)
setup();event();h.put(h.EVENT+32,WORK);h.half(WORK+4,16);opcode(0x47)
h.put(WORK+20,h.FOREIGN);h.put(VEC+16,WORK);h.put(h.FOREIGN+32,VEC)
event(h.FOREIGN,0x021a82fd,h.EVENT);recalled(2)
# Every native dialogue-list layout and both show variants keep the follower
# through their shared choice callback. Multi-message text itself stays safe.
for initializer in (0xad,0xae,0xb2):
 for show in (0xb0,0xb1):
  snap=setup();event();h.put(h.EVENT+32,WORK);h.half(WORK+4,16)
  for code in (0x3a,initializer,0xaf,show):opcode(code)
  event(h.FOREIGN,0x021a83d5,h.EVENT);kept(snap)

# One-shot storage snapshot includes the real selected Pokemon, not just pose.
RESTORE=VEC
snap=setup();event();opcode(0x130);opcode(0x14f);h.call('fws_detach');h.put(h.F+20,2)
assert h.call('fws_attach',[h.SYS,h.F,2,h.addr('scene_recall')|1])==1
assert h.call('fws_take_restore',[RESTORE])==1
assert h.u32(RESTORE)==0x52535746
assert bytes(uc.mem_read(RESTORE+4,12))==bytes(uc.mem_read(h.P+68,12))
assert bytes(uc.mem_read(RESTORE+16,12))==bytes(uc.mem_read(h.A+68,12))
assert bytes(uc.mem_read(RESTORE+40,20))==bytes(uc.mem_read(h.F+28,20))
assert not h.call('fws_take_restore',[RESTORE])
snap=setup();event();opcode(0x130);opcode(0x14f);finish();h.call('fws_detach');h.put(h.F+20,2)
assert h.call('fws_attach',[h.SYS,h.F,2,h.addr('scene_recall')|1])==1
assert not h.call('fws_take_restore',[RESTORE])
# An unsafe event invalidates an outstanding storage snapshot.
setup();event();opcode(0x130);opcode(0x14f);opcode(0xffff);recalled(1)
assert not h.call('fws_take_restore',[RESTORE])

# Safe dialogue/page/choice/camera sequences, repeated on one live actor.
snap=setup();start=len(r.deletes);allocations=len(h.alloc)
for cycle in range(h.CYCLES):
 event()
 for code in (0x2e,0x74,0x4c,0x3d,0x31,0x3d,0x47,0x1f,0x13f,0x143,0x148,0xa6):opcode(code)
 for callback in (0x021a83d5,0x021aea39,0x021aea61):
  event(h.FOREIGN,callback,h.EVENT);kept(snap);h.call(0x02016d08,[h.FOREIGN]);h.put(h.GAME+0x18,h.EVENT)
 # Stock EVENT_END runs cleanup, unpause, then halt. A leftover dialogue
 # window must not turn this mandatory cleanup child into a recall.
 opcode(0x30);assert cleanup(1<<2)==1;kept(snap);cleanup_return()
 opcode(0x2f);opcode(2)
 h.put(h.P+4,8);h.put(h.SYS,17|32)
 for _ in range(3):r.field_frame();kept(snap);assert h.u32(h.F)==6
 h.put(h.P+4,0);h.put(h.SYS,17);finish();kept(snap);assert h.u32(h.F)==2
assert len(r.deletes)==start and len(h.alloc)==allocations

# Real end-command VM dispatch creates its child before yielding. The retail
# cleanup callback/bit checker/table run intact, with presentation finalizers
# isolated as spies; unknown cleanup work recalls before any finalizer executes.
snap=setup();event();h.put(VM+0x30,CHECK);h.put(VM+0x34,ENV);uc.mem_write(VM+0x19,b'\1');h.put(VM+32,PROGRAM)
uc.mem_write(PROGRAM,struct.pack('<HH',0x30,2));h.call(0x0201592c,[VM]);kept(snap)
assert h.u32(h.GAME+0x18)==h.FOREIGN and h.u32(VM+32)==PROGRAM+2
assert h.call(0x02016cf8,[h.FOREIGN])==1;kept(snap);cleanup_return();finish();kept(snap)
mask=sum(1<<entry['index'] for entry in policy['finishers'])
snap=setup();event();before=len(finisher_calls);assert cleanup(mask)==1;kept(snap)
assert finisher_calls[before:]==[(entry['index'],h.A) for entry in policy['finishers']]
snap=setup();event();finisher_wait=True;assert cleanup(1<<12)==0;kept(snap)
assert h.call(0x02016cf8,[h.FOREIGN])==1;kept(snap)
for index in (7,8,10,11,14,31):
 setup();event();before=len(finisher_calls);assert cleanup(1<<index)==1;recalled(13)
 assert all(actor==0 for _,actor in finisher_calls[before:])
snap=setup();event();finisher_wait=True;assert cleanup(1<<12)==0
h.put(0x0216e680,(1<<12)|(1<<7));h.call(0x02016cf8,[h.FOREIGN]);recalled(13)
for offset,value in ((0,0),(16,15),(20,16)):
 setup();event();prepare_cleanup(0);h.put(h.FOREIGN+32+offset,value);h.put(h.GAME+0x18,h.FOREIGN)
 h.call('fws_poll');recalled(13)

# Exercise own conversations with the resident hooks actually installed too.
setup();r.setup();own_free=True
for _ in range(10):
 h.held=h.pressed=0;h.call('fwt_poll_input');r.conversation();r.retained()
 h.call(0x02016a88,[h.GAME]);r.field_frame();r.retained()
own_free=False

if h.NATIVE_BEHAVIOR:
 for code in range(0x69,0x99):
  snap=setup();event();actor_pos(20,20);h.call(0x02166ec8,[NPC,code]);kept(snap)
 for code,x,z in ((0x75,10,12),(0x76,10,6),(0x77,13,9),(0x78,7,9)):
  setup();event();actor_pos(x,z);h.call(0x02166ec8,[NPC,code]);recalled(4)
 # Traffic relocations do not sweep across the intervening follower tile;
 # a relocation onto that tile must still recall before committing.
 snap=setup();event();actor_pos(10,6)
 uc.mem_write(VEC,struct.pack('<iii',10*65536+32768,0,20*65536+32768))
 h.call(0x02167348,[NPC,VEC]);kept(snap)
 setup();event();actor_pos(20,20)
 uc.mem_write(VEC,struct.pack('<iii',10*65536+32768,0,9*65536+32768))
 h.call(0x02167348,[NPC,VEC]);recalled(4)
 # Rail placeholders have no world position yet; after positioning, the real
 # write guard still detects a conflict even before a cursor is allocated.
 snap=setup();h.put(NPC,1|8192);h.put(NPC+148,0)
 uc.mem_write(VEC,struct.pack('<iii',10*65536+32768,0,9*65536+32768))
 assert h.call('fws_step_clear',[h.A,VEC])==1
 event();h.call(0x02167348,[NPC,VEC]);recalled(4)
 print('Native scene additions passed: 48 wall/pedestrian classes, four three-tile collision predictions, traffic relocation destination guards and unpositioned rail actors.')

# Every audited opcode and every unaudited standard/extended value is explicit.
policy=json.loads((HERE/'event-policy.json').read_text());safe={e['opcode'] for e in policy['commands']}
for code in range(0x10000):assert bool(h.call('fws_safe_opcode',[code]))==(code in safe)
# Desert Resort -> Route 4 runs the synchronous indexed save-byte setter.
# A data-only boundary script must retain the follower in both directions.
snap=setup();event();opcode(0x262);opcode(2);kept(snap);finish();kept(snap)
for code in (0x97,0xb5,0xfb,0x103,0x116,0x1c4,0x224,0x26e,0x2d4):
 snap=setup();event();opcode(code);kept(snap)
requested={int(row['opcode'],16) for row in audit if row['decision']=='allow-requested'}
assert len(requested)==47
requested_children={int(row['opcode'],16) for row in audit if row['decision'] in
                    ('allow-requested-child-event','allow-requested-child-application')}
assert len(requested_children)==18
for code in sorted(requested|requested_children):
 snap=setup();event();opcode(code);kept(snap)

# Actual retail VM dispatch: normal checker retained, extended bypass retained,
# only executed branch bytes are observed, operands are not fetched as opcodes.
setup();event();h.put(VM+0x30,CHECK);h.put(VM+0x34,ENV);h.put(VM+12,EXT);h.put(VM+16,1);h.put(VM+20,0x8000)
h.put(EXT,0x021541c1);uc.mem_write(VM+0x19,b'\1');h.put(VM+32,PROGRAM)
uc.mem_write(PROGRAM,struct.pack('<HH',0,2));checks.clear();h.call(0x0201592c,[VM]);assert checks and h.u32(h.F+24)==h.A
setup();event();h.put(VM+0x30,CHECK);h.put(VM+0x34,ENV);uc.mem_write(VM+0x19,b'\1');h.put(VM+32,PROGRAM)
# Relative jump skips an unknown opcode. Its 32-bit operand must not be
# treated as another command fetch.
uc.mem_write(PROGRAM,struct.pack('<HIHH',0x1e,2,0xffff,2));checks.clear();h.call(0x0201592c,[VM]);assert h.u32(h.F+24)==h.A and len(checks)==2
setup();event();h.put(VM+0x30,CHECK);h.put(VM+0x34,ENV);h.put(VM+12,EXT);h.put(VM+16,1);h.put(VM+20,0x8000)
h.put(EXT,0x021541c1);uc.mem_write(VM+0x19,b'\1');h.put(VM+32,PROGRAM)
uc.mem_write(PROGRAM,struct.pack('<HH',0x8000,2));checks.clear();h.call(0x0201592c,[VM]);recalled(1);assert len(checks)==1

# Facing and NPC routes away retain; crossing is removed before action storage.
for code in (0,1,2,3,0x3c,0x42):
 snap=setup();event();h.call(0x02166ec8,[h.P,code]);kept(snap)
for code in (4,8,0xc,0x10,0x14,0x34,0x38,0x4c,0x60,0xa7):
 snap=setup();event();actor_pos(20,20);h.call(0x02166ec8,[NPC,code]);kept(snap)
snap=setup();event();actor_pos(10,8);h.call(0x02166ec8,[NPC,9]);recalled(4);assert struct.unpack('<H',uc.mem_read(NPC+38,2))[0]==9
snap=setup();event();actor_pos(10,8,2);h.call(0x02166ec8,[NPC,9]);kept(snap)
for code in (8,0x2c,0x34,0x43):
 setup();event();h.call(0x02166ec8,[h.P,code]);recalled(3)
if os.environ.get('FOLLOWING_VARIANT','full')=='full' or h.NATIVE_BEHAVIOR:
 for code in range(0x54,0x5c):
  snap=setup();event();h.put(h.GAME+0x18,0)
  h.put(h.P,h.u32(h.P)|2) # initialized retail player uses world-step path
  h.call(0x02166ec8,[h.P,code]);kept(snap)
  uc.mem_write(VEC,struct.pack('<iii',11*65536,0,10*65536))
  h.call(0x02167348,[h.P,VEC]);kept(snap)
  # A later live event cannot inherit the event-end running exemption.
  event();h.call(0x02166ec8,[h.P,code]);recalled(3)
 snap=setup();event();h.put(h.GAME+0x18,0);h.put(h.P,h.u32(h.P)|2)
 h.call(0x02166ec8,[h.P,0x58]);kept(snap)
 uc.mem_write(VEC,struct.pack('<iii',13*65536,0,10*65536))
 h.call(0x02167348,[h.P,VEC]);recalled(3) # teleport-scale step
 setup();event();h.put(h.GAME+0x18,0);h.put(h.P,h.u32(h.P)|2)
 h.call(0x02166ec8,[h.P,0x58])
 uc.mem_write(VEC,struct.pack('<iii',11*65536,0,10*65536))
 h.call(0x02167c0c,[h.P,VEC,0]);recalled(3) # direct placement
else:
 # The no-live-event running exemption is a pre-existing full-only policy.
 for code in range(0x54,0x5c):
  setup();event();h.put(h.GAME+0x18,0);h.put(h.P,h.u32(h.P)|2)
  h.call(0x02166ec8,[h.P,code]);recalled(3)
setup();event();h.call(0x02166ec8,[NPC,0xc0]);recalled(7)

# Common field-event setup pauses autonomous actor movement. A dormant queued
# route from a random mover must not recall the follower during NPC, sign, or
# static-furniture text. The exact stock sign/furniture preamble also reports
# interaction progress through 0x276 before sound/message presentation. If the
# actor actually receives a coordinate write, the synchronous commit hook still
# recalls before the conflicting write.
for presentation in ((0x74,0x3d),(0x276,0xa6,0x43,0x4b),(0x276,0xa6,0x3d,0x4b)):
 snap=setup();event();opcode(0x2e);h.put(NPC+4,8);actor_pos(10,8)
 h.call(0x02166ec8,[NPC,9]);kept(snap)
 for code in presentation:opcode(code)
 kept(snap);opcode(0x2f);finish();kept(snap)
setup();event();opcode(0x2e);h.put(NPC+4,8);actor_pos(10,8)
uc.mem_write(VEC,bytes(uc.mem_read(h.A+68,12)));h.call(0x02167348,[NPC,VEC]);recalled(4)

# Private rail cursor follows rail direction/curve, not cardinal screen axes.
for crossing in (False,True):
 snap=setup();event();h.controller=2;h.put(NPC,1|8192);actor_pos(10,8 if crossing else 20)
 h.put(NPC+148,RAIL);h.put(RAIL,1);h.put(RAIL+120,MAN);uc.mem_write(RAIL+56,bytes(uc.mem_read(NPC+68,12)));old=bytes(uc.mem_read(RAIL,124))
 rail_curve=True;h.call(0x02166ec8,[NPC,0xb]);assert bytes(uc.mem_read(RAIL,124))==old
 if crossing:recalled(4)
 else:kept(snap)
setup();event();h.put(NPC,1|8192);h.put(NPC+148,0);h.call(0x02166ec8,[NPC,8]);recalled(7)
# Non-grid free movement is checked at its actual native world-position write.
snap=setup();event();h.controller=1;actor_pos(20,20);uc.mem_write(VEC,struct.pack('<iii',21*65536,0,20*65536));h.call(0x02167348,[NPC,VEC]);kept(snap)
setup();event();h.controller=1;actor_pos(10,8);uc.mem_write(VEC,bytes(uc.mem_read(h.A+68,12)));h.call(0x02167348,[NPC,VEC]);recalled(4)

# Direct placements and pool/ID conflicts are checked before native operations.
for target,reason in ((h.P,3),(NPC,4)):
 setup();event();actor_pos(20,20);uc.mem_write(VEC,bytes(uc.mem_read(h.A+68,12)));h.call(0x02167c0c,[target,VEC,0]);recalled(reason)
 assert observed[-1]==('position',target,0)
snap=setup();event();actor_pos(20,20);uc.mem_write(VEC,struct.pack('<iii',22*65536,0,22*65536));h.call(0x02167c0c,[NPC,VEC,0]);kept(snap)
for conflict in ('id','pool','space','safe'):
 snap=setup();event()
 if conflict=='id':h.half(ENTITY,0xf0)
 if conflict=='pool':h.put(NPC+256,1)
 if conflict=='space':h.half(ENTITY+28,10);h.half(ENTITY+30,9)
 h.call(ex[symbol_hash('FollowingEventAllocate')],[h.SYS,ENTITY])
 if conflict=='safe':kept(snap)
 else:recalled({'id':5,'pool':6,'space':4}[conflict]);assert observed[-1][2]==0
 # Actor absence persists after native locks clear while the event is live.
 if conflict!='safe':h.put(h.P+4,0);r.field_frame();assert not h.u32(h.F+24)
snap=setup();event();h.call(0x02166980,[NPC]);kept(snap)
setup();event();before=len(r.deletes);h.call(0x02166980,[h.A]);recalled(11);assert len(r.deletes)==before+1
setup();event();h.half(ENTITY,0xf0)
efuncs=elf_functions(PACKAGE_BUILD/f'PokewebFollowingEvents{MODULE_SUFFIX}.elf')[1]
args=[h.SYS,0,0,0]+list(struct.unpack('<9I',uc.mem_read(ENTITY,36)))
assert h.call(EBASE+efuncs['THUMB_BRANCH_LINK_12_0x02166836'][0],args)==h.A;recalled(5)
setup();event();uc.mem_write(VEC,struct.pack('<iii',0,0,0));before=len(observed);h.call(0x02167c0c,[h.A,VEC,0]);recalled(5)
assert not any(entry[0]=='position' for entry in observed[before:]) # no use after deletion

# Child replacement, nested VM lifetimes and bounded storage.
setup();event();uc.mem_write(h.FOREIGN,struct.pack('<5I',h.EVENT,0x02008001,0,0,h.GAME));h.put(h.GAME+0x18,h.FOREIGN)
h.call('fws_poll');recalled(2)
setup();event();uc.mem_write(h.FOREIGN,struct.pack('<5I',h.EVENT,0x02008009,0,0,h.GAME));h.put(h.GAME+0x18,h.FOREIGN)
assert h.call(0x02016cf8,[h.FOREIGN])==37;recalled(2);assert observed[-1]==('unknown-child',0)
snap=setup();event()
for i in range(3):
 vm=VM+i*64
 if i:uc.mem_write(vm,bytes(uc.mem_read(VM,64)))
 opcode(0x3d,vm)
kept(snap);finish()
snap=setup();event()
for i in range(60):
 vm=0x02210000+i*64;uc.mem_write(vm,bytes(uc.mem_read(VM,64)));opcode(0,vm)
 # VM_Free runs after its environment is freed; poison that pointer first.
 h.put(vm+0x2c,0xdead0000);h.call(0x020158f8,[vm]);kept(snap)
setup();event()
for i in range(49):
 vm=0x02210000+i*64;uc.mem_write(vm,bytes(uc.mem_read(VM,64)));opcode(0,vm)
recalled(9)
setup();event();h.put(h.F+20,2);r.field_frame();assert not h.u32(h.F+24) and h.u32(h.addr('FollowingDebug')+20)&1024

# An unsafe native callback must wait for the whole recall before its script
# can warp, move the player or tear down the field. The callback remains the
# same node and resumes exactly once when the effect releases it.
setup();h.put(h.addr('fwfx')+40,1);before=len(observed)
event(h.EVENT,0x02008009)
assert h.call('fwfx_recalling') and not any(item[0]=='unknown-child' for item in observed[before:])
for _ in range(11):
 h.call('fwfx_tick')
 assert h.call(0x02016cf8,[h.EVENT])==0
 assert not any(item[0]=='unknown-child' for item in observed[before:])
h.call('fwfx_tick')
assert not h.call('fwfx_recalling')
assert h.call(0x02016cf8,[h.EVENT])==37
assert [item for item in observed[before:] if item[0]=='unknown-child']==[('unknown-child',0)]
h.put(h.addr('fwfx')+40,0) # Return the shared harness to its unloaded-effect baseline.

# Unbind before unload. Resident hooks must be transparent without a field.
setup();event();h.call('fws_detach')
snap=bytes(uc.mem_read(debug,44)) if debug is not None else None
opcode(0xffff)
if snap is not None:assert bytes(uc.mem_read(debug,44))==snap
callback_result=37;assert h.call(0x02016cf8,[h.EVENT])==37
assert not h.call('fws_poll')
for generation in range(2,12):
 h.put(h.F+20,generation);assert h.call('fws_attach',[h.SYS,h.F,generation,h.addr('scene_recall')|1])==1
 h.call('fws_detach')
print(f'Scene checks passed: two linked packaged DLLs; {h.CYCLES} retained-actor cycles; all 65536 opcode classifications; retail normal/extended VM dispatch; retail Repel Yes/No script paths; 12-tick callback hold; child events; bounded concurrent VMs; paused routes; grid/rail/world conflicts; player movement; allocation/deletion ordering; completion latch; unload/reload. Native services isolated; emulator acceptance pending.')
