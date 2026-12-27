"""Offline score/recording alignment. Automatic chroma-DTW is a review candidate, never instrument recognition."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import numpy as np


def read_json(path):
    p = Path(path)
    if p.stat().st_size > 32 * 1024 * 1024:
        raise ValueError('JSON exceeds 32 MB')
    return json.loads(p.read_text(encoding='utf-8-sig'))


def sha256(path):
    with Path(path).open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()


def score_seconds(q, tempos):
    total = 0.
    for i, t in enumerate(tempos):
        end = tempos[i+1]['quarter'] if i+1 < len(tempos) else q
        total += max(0., min(q, end)-t['quarter'])*60/t['bpm']
    return total


def validate_score(score):
    if score.get('schema_version') != 1 or score.get('mode') != 'score_unaligned' or score.get('time_domain') != 'score':
        raise ValueError('Expected parser score-time output')
    events = score.get('events')
    if not isinstance(events, list) or not 0 < len(events) <= 100000:
        raise ValueError('Invalid score events')
    for e in events:
        a, b = e['start_score_sec'], e['end_score_sec']
        if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (a, b)) or a < 0 or b <= a:
            raise ValueError('Invalid score interval')
    duration = max(e['end_score_sec'] for e in events)
    if duration > 7200:
        raise ValueError('Score exceeds two hours')
    return duration


def validate_anchors(anchors, score_end, recording_end):
    a = np.asarray(anchors, dtype=float)
    if a.ndim != 2 or a.shape[1] != 2 or not 2 <= len(a) <= 40000 or not np.isfinite(a).all():
        raise ValueError('Anchors must be finite [score_sec, recording_sec] pairs')
    if (a < 0).any() or (np.diff(a, axis=0) <= 0).any():
        raise ValueError('Both anchor clocks must increase strictly')
    if a[0, 0] != 0 or a[-1, 0] < score_end or a[-1, 1] > recording_end:
        raise ValueError('Anchors must cover all score events within the recording; no extrapolation')
    return a


def normalize(x):
    return x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-8)


def score_chroma(score, step=.2):
    duration = validate_score(score)
    tempos = score['tempo_map']
    if not tempos or tempos[0]['quarter'] != 0:
        raise ValueError('Missing initial score tempo')
    for i,t in enumerate(tempos):
        if not all(math.isfinite(t[k]) for k in ('quarter','bpm')) or t['bpm'] <= 0 or (i and t['quarter'] <= tempos[i-1]['quarter']):
            raise ValueError('Invalid tempo map')
    x = np.zeros((math.ceil(duration/step)+1, 12), dtype=np.float32)
    if not score.get('notes'):
        raise ValueError('Automatic alignment requires score notes/pitches')
    for n in score['notes']:
        start, end = score_seconds(n['start_q'],tempos), score_seconds(n['end_q'],tempos)
        lo, hi = max(0,math.floor(start/step)), min(len(x),math.ceil(end/step))
        for p in n['pitches_midi']:
            if not math.isfinite(p) or not 0 <= p <= 127:
                raise ValueError('Invalid concert pitch')
            for harmonic in (1,2,3,4):
                pc = round(p+12*math.log2(harmonic)) % 12
                x[lo:hi,pc] += 1/harmonic
    return normalize(np.sqrt(x)), duration


def audio_chroma(path, step=.2):
    # Bounded block decoding; original FLAC/WAV is opened read-only. No waveform or source audio is written.
    import soundfile as sf
    from scipy.signal import resample_poly
    rate = 11025
    with sf.SoundFile(str(path)) as f:
        duration = len(f)/f.samplerate
        if not 1 <= duration <= 7200:
            raise ValueError('Recording duration outside 1 second to 2 hours')
        sr = f.samplerate
        divisor = math.gcd(rate,sr)
        blocks = [resample_poly(b.mean(axis=1),rate//divisor,sr//divisor).astype(np.float32)
                  for b in f.blocks(blocksize=sr*10,dtype='float32',always_2d=True)]
    y = np.concatenate(blocks)
    nfft = 8192
    frequencies = np.fft.rfftfreq(nfft,1/rate)
    mask = (frequencies >= 32) & (frequencies <= 4000)
    pitch = 69+12*np.log2(frequencies[mask]/440)
    pc = np.round(pitch).astype(int)%12
    # Weight bins near equal-tempered pitch centres; reduce broadband percussion contribution.
    weights = np.exp(-.5*((pitch-np.round(pitch))/.20)**2)
    frames = math.ceil(duration/step)+1
    x = np.zeros((frames,12),np.float32)
    energy = np.zeros(frames,np.float32)
    padded = np.pad(y,(nfft//2,nfft//2))
    window = np.hanning(nfft)
    for i in range(frames):
        at = round(i*step*rate)
        segment = padded[at:at+nfft]
        if len(segment) < nfft:
            segment = np.pad(segment,(0,nfft-len(segment)))
        energy[i] = np.sqrt(np.mean(segment**2))
        magnitude = np.abs(np.fft.rfft(segment*window))[mask]
        x[i] = np.bincount(pc,weights=np.sqrt(magnitude)*weights,minlength=12)
    if energy.max() < 1e-7:
        raise ValueError('Recording is silent')
    x[energy < max(1e-7,energy.max()*1e-5)] = 0
    return normalize(x), duration, energy


def dtw_path(a,b,centres=None,radius=None):
    """Cosine DTW with insertion penalties, two cost rows and bounded backtrace storage."""
    n,m = len(a),len(b)
    if not n or not m or n*m > 400_000_000:
        raise ValueError('Alignment dimensions outside budget')
    previous = np.full(m,np.inf)
    traces = []
    for i in range(n):
        lo,hi = (0,m) if centres is None else (max(0,int(centres[i])-radius),min(m,int(centres[i])+radius+1))
        current = np.full(m,np.inf)
        cost = np.clip(1-b[lo:hi]@a[i],0,1)
        row = np.zeros(hi-lo,np.uint8)
        for j in range(lo,hi):
            if i == 0 and j == 0:
                current[j] = cost[j-lo]
                continue
            diag = previous[j-1] if i and j else math.inf
            up = previous[j]+.08 if i else math.inf
            left = current[j-1]+.08 if j else math.inf
            k = 0 if diag <= up and diag <= left else 1 if up <= left else 2
            current[j] = (diag if k==0 else up if k==1 else left)+cost[j-lo]
            row[j-lo] = k
        traces.append((lo,row));previous = current
    if not math.isfinite(previous[-1]):
        raise ValueError('No alignment path; expand corridor or provide manual anchors')
    i,j = n-1,m-1
    path=[]
    while True:
        path.append((i,j))
        if i==0 and j==0:break
        lo,row = traces[i];k = row[j-lo]
        if k==0:i-=1;j-=1
        elif k==1:i-=1
        else:j-=1
        if i<0 or j<0:raise ValueError('Invalid backtrace')
    return np.asarray(path[::-1])


def suggest_anchors(score,audio,score_end,recording_end,step=.2):
    # Coarse path at 1 Hz then refine within +/- 20 seconds at 5 Hz.
    coarse=dtw_path(score[::5],audio[::5])
    by_i={}
    for i,j in coarse:by_i.setdefault(i,[]).append(j)
    xi=np.array(list(by_i));yj=np.array([np.median(by_i[i]) for i in xi])
    centres=np.interp(np.arange(len(score))/5,xi,yj)*5
    centres[0]=0;centres[-1]=len(audio)-1
    path=dtw_path(score,audio,centres,100)
    groups={}
    for i,j in path:groups.setdefault(i,[]).append(j)
    anchors=[[0.,0.]]
    for i in sorted(groups):
        s=i*step;r=float(np.median(groups[i]))*step
        if 0 < s < score_end and anchors[-1][1] < r < recording_end:
            anchors.append([s,r])
    anchors.append([score_end,recording_end])
    similarity=np.sum(score[path[:,0]]*audio[path[:,1]],axis=1)
    report={'method':'chroma-dtw-v1','frame_sec':step,'mean_cosine_similarity':float(np.mean(similarity)),
            'low_similarity_fraction':float(np.mean(similarity < .65)),
            'reviewed':False,'warning':'Similarity is NOT timing accuracy. Check entrances, repeats, pauses and ending by listening.',
            'windows':[]}
    for start in range(0,math.ceil(recording_end),30):
        sel=(path[:,1]*step>=start)&(path[:,1]*step<start+30)
        if sel.any():report['windows'].append({'start_sec':start,'end_sec':min(start+30,recording_end),'mean_similarity':float(similarity[sel].mean())})
    return validate_anchors(anchors,score_end,recording_end),report


def align_events(score,anchors,recording,layout,report):
    end=validate_score(score)
    a=validate_anchors(anchors,end,recording['duration_sec'])
    events=[]
    for e in score['events']:
        start,stop=np.interp([e['start_score_sec'],e['end_score_sec']],a[:,0],a[:,1])
        if stop<=start:raise ValueError('Alignment collapsed a note interval')
        events.append({'section':e['section'],'start_sec':float(start),'end_sec':float(stop)})
    return {'schema_version':1,'mode':'score_aligned','time_domain':'recording','layout':layout,
            'duration_sec':recording['duration_sec'],'recording':recording,'score_source':score.get('source'),
            'alignment':dict(report,anchors=a.tolist()),'events':events}


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('score',type=Path);p.add_argument('recording',type=Path);p.add_argument('--output',type=Path,required=True)
    p.add_argument('--anchors',type=Path,help='JSON array of [score seconds, recording seconds]; strict full coverage')
    p.add_argument('--layout',choices=['symphony','chamber','solo'],default='symphony')
    p.add_argument('--review-notes',help='Explicit human review evidence; only with manual anchors')
    args=p.parse_args()
    try:
        if args.output.exists():raise ValueError('Output must be a new file')
        if args.review_notes and not args.anchors:raise ValueError('Automatic suggestions must be reviewed before being marked reviewed')
        import soundfile as sf
        score=read_json(args.score);end=validate_score(score)
        info=sf.info(str(args.recording))
        duration=info.frames/info.samplerate
        recording={'path':str(args.recording.resolve()),'raw_path':'file://'+str(args.recording.resolve()),
                   'subsong':0,'duration_sec':duration,'file_size':args.recording.stat().st_size,'sha256':sha256(args.recording)}
        if args.anchors:
            anchors=read_json(args.anchors)
            report={'method':'manual-piecewise-linear','reviewed':bool(args.review_notes),'review_notes':args.review_notes or ''}
        else:
            print('Extracting recording chroma (read-only)...',flush=True)
            audio,_,_=audio_chroma(args.recording)
            symbolic,_=score_chroma(score)
            print('Aligning coarse/refined paths...',flush=True)
            anchors,report=suggest_anchors(symbolic,audio,end,duration)
        result=align_events(score,anchors,recording,args.layout,report)
        layout=read_json(Path(__file__).resolve().parents[2]/f'theme/assets/classical/layouts/{args.layout}.json')
        ids={s['id'] for s in layout['sections']}
        if any(e['section'] not in ids for e in result['events']):raise ValueError('Score section not present in requested layout')
        result['alignment']['score_json_sha256']=sha256(args.score)
        with args.output.open('x',encoding='utf-8') as f:json.dump(result,f,ensure_ascii=False,allow_nan=False,separators=(',',':'))
        print(f"Wrote {len(result['events'])} intervals; reviewed={report['reviewed']}. Original audio unchanged.")
    except Exception as e:p.exit(2,f'Alignment error: {e}\n')


if __name__=='__main__':main()
