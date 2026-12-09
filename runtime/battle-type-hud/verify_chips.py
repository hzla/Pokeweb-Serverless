"""Execute the italic-chip ARM builds against the shared native fixtures."""
from pathlib import Path
import hashlib, json
import verify

HERE=Path(__file__).resolve().parent
verify.ASSETS=json.loads((HERE/'assets-chips.json').read_text())

def status_label_checks(h,checks,positions,pair):
    # The circular and chip styles move the native status label onto the HP
    # tag (overlay-168 offsets {-30,8},{-38,8} -> {-12,8},{-20,8}) and keep
    # their icons while a condition is shown.
    assert h.statusOffsets()==verify.MOVED_STATUS_OFFSETS
    for p,layout in positions:
        h.add(p,pair,layout,caught=bool(p&1))
        for status in range(1,7):
            h.invoke('Status',verify.G,status,p);h.check(p,pair,layout,status=True)
            h.writes.clear();h.invoke('Main',verify.G);assert not h.writes
            h.invoke('Status',verify.G,0,p);h.check(p,pair,layout)
        h.invoke('Del',verify.G,p)
    checks.append('the native status label moves onto the HP tag; all six statuses keep the icons and preserve the native caught marker')
    # Another patch's offsets are left alone; the icons then make room for the
    # label at its unknown position, as the other styles do.
    other=verify.Harness(h.game,h.module)
    at=other.profile['data']['StatusOffsets']['address']
    foreign=bytes.fromhex('e2ff0900daff0900')
    other.c.mem_write(at,foreign)
    for p,layout in positions[:4]:
        other.add(p,pair,layout)
        other.invoke('Status',verify.G,3,p);other.check(p,pair,layout,status=True,painted=False)
        other.invoke('Status',verify.G,0,p);other.check(p,pair,layout)
        other.invoke('Del',verify.G,p)
    assert other.statusOffsets()==foreign
    checks.append('an unrecognized status label table is never rewritten; icons then step aside for the label')

def test(game):
    h=verify.Harness(game,'TypeIconsChips');checks=[]
    a=verify.ASSETS
    assert a['variant']=='chips' and a['iconWidth']==16 and a['iconHeight']==9 and a['backgroundWidth']==30
    bit=lambda x:0x8000>>x
    # 12-wide rows leaning one pixel per two rows; the fill is the 4-connected interior.
    assert a['outline']==[sum(bit(x) for x in range((8-y)//2,(8-y)//2+12)) for y in range(9)]
    assert all(not symbol[y]&~a['fill'][y] for symbol in a['symbols'] for y in range(9))
    assert all(not symbol[0] and not symbol[8] for symbol in a['symbols'])
    checks.append('all 18 hand-drawn 8x7 chip symbols fit the interior of 12-wide chips leaning one pixel per two rows')
    # Only native checker pixels take a backup bit; the widest stack must fit
    # the 144 bits (18 bytes) the record reserves.
    import re
    src=(HERE/'assets-chips.h').read_text()
    nums=[int(n) for n in re.findall(r'\d+',src.split('PanelBackground[4][255] = {',1)[1])]
    tables=[nums[i*255:(i+1)*255] for i in range(4)]
    worst=0
    for t in range(4):
        for left in ((0,) if t in (0,2) else (5,1,9)):
            back=lambda x,y:(tables[t][((y-15)*30+x)//2]>>((((y-15)*30+x)&1)*4))&15
            for places in ([(left+4,16),(left,23)],[(left+2,19)]):
                n=sum(1 for L,T in places for y in range(9) for x in range(16)
                      if not (T==16 and y==8)
                      and a['outline'][8 if T==16 and y==7 else y]&bit(x)
                      and back(L+x,T+y) in (3,13))
                worst=max(worst,n)
    assert worst<=144,worst
    checks.append(f'the widest chip stack needs {worst} of the 144 one-bit checker backups')

    positions=((0,0),(1,0),(2,1),(3,1),(4,2),(5,2),(6,2),(7,2))
    for p,layout in positions:
        for typ in range(18):
            pair=(typ,typ) if typ&1 else (typ,(typ+1)%18)
            h.add(p,pair,layout);h.check(p,pair,layout)
        h.invoke('Del',verify.G,p)
    checks.append('all 18 type IDs draw as mono/dual icons in all player and enemy slots')

    # Native text rasterization puts shadow ink on the old top edge.
    # Include both sides of a double battle and test mono/dual transitions.
    for pos in (2,3,4,5):
        key=(0,pos&1)
        original=h.raw[key]
        header=bytearray(original)
        x=19 if pos==3 else 10
        verify.setpixel(header,x,15,2)
        h.raw[key]=bytes(header)
        mon=h.add(pos,(12,12),1)
        h.check(pos,(12,12),1)
        h.liveTypes[mon]=(5,2)
        h.invoke('Main',verify.G)
        h.check(pos,(5,2),1)
        h.invoke('Del',verify.G,pos)
        assert h.image(pos,1)==verify.normalized(bytes(header))
        h.raw[key]=original

    status_label_checks(h,checks,positions,(9,2))

    # A native write over one painted checker pixel stays, and the bits of the
    # pixels after it still line up: the slot advances even for skipped pixels.
    for p,layout in positions:
        mon=h.add(p,(9,2),layout)
        a=verify.ASSETS;left=(65-{1:60,3:64,5:60,7:56}[p]) if p&1 else 0
        x,y=next((x,y) for y in range(9) for x in range(16) if a['outline'][y]&(0x8000>>x) and not a['fill'][y]&(0x8000>>x))
        X,Y=left+4+x,16+y
        image=bytearray(h.image(p,layout));verify.setpixel(image,X,Y,1)
        h.c.mem_write(0x06400000+p*0x1000,bytes(image))
        h.liveTypes[mon]=(10,11);h.invoke('Main',verify.G)
        expected=bytearray(verify.normalized(h.raw[(2 if layout==2 else 0,p&1)]))
        if p&1:verify.enemy_header(expected,p)
        elif layout==0:verify.player_header(expected)
        verify.setpixel(expected,X,Y,1)
        assert h.image(p,layout)==bytes(expected),(p,layout)
        # The changed panel no longer matches its samples, so the binding
        # stops with a layout diagnostic instead of painting over it.
        assert h.c.mem_read(h.state+360,1)[0]==2 and h.get(h.state+(p if p<2 else p-2)*60)==0
        h.c.mem_write(h.state+360,b'\0')
        h.invoke('Del',verify.G,p)
        h.c.mem_write(0x06400000+p*0x1000,h.raw[(2 if layout==2 else 0,p&1)])
    checks.append('a native write inside the chips is preserved and every later pixel restores from its own backup bit')

    for p,layout in positions:
        h.add(p,(17,17),layout,caught=bool(p&1))
        mon=0x02273000+p*0x300;h.liveTypes[mon]=(10,10)
        h.invoke('Main',verify.G);h.check(p,(10,10),layout)
        h.writes.clear();h.invoke('Main',verify.G);assert not h.writes
        h.invoke('Del',verify.G,p)
    checks.append('live type changes repaint once; unchanged frames perform no video writes')

    for p,layout in positions:
        h.add(p,(9,2),layout,caught=bool(p&1));h.invoke('Del',verify.G,p)
        expected=bytearray(verify.normalized(h.raw[(2 if layout==2 else 0,p&1)]))
        if p&1 and p in h.caught: verify.caught_ball(expected,False)
        assert h.image(p,layout)==bytes(expected)
    checks.append('teardown restores every panel and marker byte')
    return checks

def main():
    reports={game:test(game) for game in ('B2','W2')}
    hashes={game:hashlib.sha256((HERE/'build'/f'TypeIconsChips{game}.dll').read_bytes()).hexdigest() for game in ('B2','W2')}
    out={'compiled_arm_checks':reports,'release_sha256':hashes,'writable_state_bytes':364,
         'allocation_calls_from_module':0,'emulator_frames_executed':False}
    (HERE/'build/chips-verification.json').write_text(json.dumps(out,indent=2)+'\n')
    print(json.dumps(out,indent=2))

if __name__=='__main__':main()
