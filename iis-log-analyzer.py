#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
IIS 日志分析工具 (W3SVC1)
安装: pip install flask
运行: python iis_log_analyzer.py
访问: http://127.0.0.1:5000
"""
import os
import heapq
from collections import Counter, deque
from datetime import datetime
from flask import Flask, request, jsonify, Response

LOG_DIR = r"/Users/zhaoyuan/Desktop/work/iislog"
SLOW_TOP_N = 50
ERROR_KEEP = 100

TIME_BUCKETS = [
    (0, 100, '<100ms'),
    (100, 500, '100-500ms'),
    (500, 1000, '0.5-1s'),
    (1000, 3000, '1-3s'),
    (3000, 10000, '3-10s'),
    (10000, None, '>10s'),
]

app = Flask(__name__)


def safe_log_path(name):
    """只允许 LOG_DIR 下、以 .log 结尾的真实文件。"""
    name = os.path.basename(name)
    if not name.lower().endswith('.log'):
        return None
    p = os.path.realpath(os.path.join(LOG_DIR, name))
    base = os.path.realpath(LOG_DIR)
    if os.path.normcase(os.path.dirname(p)) != os.path.normcase(base):
        return None
    if not os.path.isfile(p):
        return None
    return p


def list_log_files():
    if not os.path.isdir(LOG_DIR):
        return None
    out = []
    for name in os.listdir(LOG_DIR):
        if not name.lower().endswith('.log'):
            continue
        p = os.path.join(LOG_DIR, name)
        if not os.path.isfile(p):
            continue
        st = os.stat(p)
        out.append({
            'name': name,
            'size': st.st_size,
            'mtime': datetime.fromtimestamp(st.st_mtime).strftime('%Y-%m-%d %H:%M:%S'),
        })
    out.sort(key=lambda x: x['mtime'], reverse=True)
    return out


def uri_full(rec):
    stem = rec.get('cs-uri-stem', '-')
    query = rec.get('cs-uri-query', '-')
    if query and query != '-':
        return stem + '?' + query
    return stem


def analyze(files, start_date=None, end_date=None):
    total = 0
    status_counter = Counter()
    status_class = Counter()
    hour_counter = Counter()
    day_counter = Counter()
    url_counter = Counter()
    ip_counter = Counter()
    ua_counter = Counter()
    method_counter = Counter()
    time_bucket_counter = Counter({label: 0 for _, _, label in TIME_BUCKETS})
    slow_heap = []          # (time_taken, seq, rec)
    recent_errors = deque(maxlen=ERROR_KEEP)
    ips = set()
    time_sum = 0
    time_count = 0
    time_max = 0
    slow_count = 0
    parse_errors = 0
    seq = 0
    per_file = []

    for name in files:
        path = safe_log_path(name)
        if not path:
            continue
        file_rows = 0
        fields = None
        with open(path, 'r', encoding='utf-8', errors='replace') as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                if line.startswith('#'):
                    if line.startswith('#Fields:'):
                        fields = line.split(':', 1)[1].strip().split()
                    continue
                if not fields:
                    continue
                parts = line.split(' ')
                if len(parts) != len(fields):
                    parse_errors += 1
                    continue
                rec = dict(zip(fields, parts))

                date = rec.get('date')
                if not date:
                    continue
                if start_date and date < start_date:
                    continue
                if end_date and date > end_date:
                    continue

                file_rows += 1
                total += 1

                # 状态码
                status = rec.get('sc-status', '-')
                status_counter[status] += 1
                if status and status[0] in '12345':
                    status_class[status[0] + 'xx'] += 1

                # 响应时间
                tt = rec.get('time-taken')
                t = None
                if tt and tt != '-':
                    try:
                        t = int(tt)
                    except ValueError:
                        t = None
                if t is not None:
                    time_sum += t
                    time_count += 1
                    if t > time_max:
                        time_max = t
                    if t > 3000:
                        slow_count += 1
                    for lo, hi, label in TIME_BUCKETS:
                        if t >= lo and (hi is None or t < hi):
                            time_bucket_counter[label] += 1
                            break
                    seq += 1
                    if len(slow_heap) < SLOW_TOP_N:
                        heapq.heappush(slow_heap, (t, seq, rec))
                    elif t > slow_heap[0][0]:
                        heapq.heapreplace(slow_heap, (t, seq, rec))

                # 时间维度
                time_s = rec.get('time', '')
                if len(time_s) >= 2:
                    hour_counter[date + ' ' + time_s[:2]] += 1
                else:
                    hour_counter[date] += 1
                day_counter[date] += 1

                # 维度统计
                url_counter[rec.get('cs-uri-stem', '-')] += 1
                ip = rec.get('c-ip', '-')
                ip_counter[ip] += 1
                if ip != '-':
                    ips.add(ip)
                ua_counter[rec.get('cs(User-Agent)', '-')] += 1
                method_counter[rec.get('cs-method', '-')] += 1

                # 错误请求
                if status and status[0] in '45':
                    recent_errors.append({
                        'date': date,
                        'time': time_s,
                        'method': rec.get('cs-method', '-'),
                        'url': uri_full(rec),
                        'status': status,
                        'ip': ip,
                        'time_taken': t if t is not None else '',
                        'ua': rec.get('cs(User-Agent)', '-'),
                    })

        per_file.append({'name': name, 'rows': file_rows})

    # 慢请求列表（降序）
    slow_list = []
    for t, _, r in sorted(slow_heap, key=lambda x: x[0], reverse=True):
        slow_list.append({
            'time_taken': t,
            'date': r.get('date', ''),
            'time': r.get('time', ''),
            'method': r.get('cs-method', '-'),
            'url': uri_full(r),
            'status': r.get('sc-status', '-'),
            'ip': r.get('c-ip', '-'),
            'ua': r.get('cs(User-Agent)', '-'),
        })

    def top(counter, n=20):
        return [{'name': k, 'value': v} for k, v in counter.most_common(n)]

    error_count = sum(v for k, v in status_counter.items() if k and k[0] in '45')

    return {
        'ok': True,
        'summary': {
            'total': total,
            'unique_ips': len(ips),
            'avg_time': round(time_sum / time_count, 2) if time_count else 0,
            'max_time': time_max,
            'slow_count': slow_count,
            'error_count': error_count,
            'error_rate': round(error_count * 100.0 / total, 2) if total else 0,
        },
        'status': [{'name': k, 'value': v} for k, v in sorted(status_counter.items(),
                                                              key=lambda x: (-x[1], x[0]))],
        'status_class': [{'name': k, 'value': v} for k, v in sorted(status_class.items())],
        'timeline': {
            'hourly': [{'name': k, 'value': hour_counter[k]} for k in sorted(hour_counter)],
            'daily': [{'name': k, 'value': day_counter[k]} for k in sorted(day_counter)],
        },
        'time_buckets': [{'name': label, 'value': time_bucket_counter[label]}
                         for _, _, label in TIME_BUCKETS],
        'top_urls': top(url_counter, 20),
        'top_ips': top(ip_counter, 20),
        'top_uas': top(ua_counter, 20),
        'methods': top(method_counter, 10),
        'slow_requests': slow_list,
        'recent_errors': list(reversed(recent_errors)),   # 最新在前
        'per_file': per_file,
        'parse_errors': parse_errors,
    }

# ---------------- 优化前后对比 ----------------

def classify_url(stem, mode):
    """按指定方式给 URL 分类。"""
    if not stem or stem == '-':
        return '(empty)'
    if mode == 'ext':
        last = stem.rsplit('/', 1)[-1]
        if '.' in last:
            return last.rsplit('.', 1)[1].lower()
        return '(no-ext)'
    parts = [p for p in stem.split('/') if p]
    if not parts:
        return '/'
    if mode == 'prefix1':
        return '/' + parts[0]
    if mode == 'prefix2':
        return '/' + parts[0] if len(parts) == 1 else '/' + parts[0] + '/' + parts[1]
    if mode == 'full':
        return stem
    return stem


def normalize_pivot(s):
    """把 '2026-11-17T23:00' / '2026-11-17 23:00' 规范成 'YYYY-MM-DD HH:MM:SS'。"""
    s = (s or '').strip().replace('T', ' ')
    if not s:
        return '2026-11-17 23:00:00'
    if len(s) == 10:
        return s + ' 00:00:00'
    if len(s) == 16:
        return s + ':00'
    if len(s) == 13:
        return s + ':00:00'
    return s


def _new_bucket():
    return {'count': 0, 'time_sum': 0, 'time_count': 0,
            'times': [], 'slow': 0, 'errors': 0, 'max': 0}


def _finalize_bucket(b):
    times = b['times']
    n = len(times)
    p95 = 0
    if n:
        s = sorted(times)                       # 精确 P95，大日志排序会占一些时间和内存
        idx = min(n - 1, max(0, int(round(0.95 * (n - 1)))))
        p95 = s[idx]
    return {
        'count': b['count'],
        'avg': round(b['time_sum'] / b['time_count'], 1) if b['time_count'] else 0,
        'p95': p95,
        'max': b['max'],
        'slow': b['slow'],
        'errors': b['errors'],
        'errorRate': round(b['errors'] * 100.0 / b['count'], 2) if b['count'] else 0,
    }


def _pct(before, after):
    if before == 0:
        return None if after > 0 else 0
    return round((after - before) * 100.0 / before, 1)


def compare(files, pivot_str, group_by='prefix1', start_date=None, end_date=None):
    stats = {}
    parse_errors = 0
    total_rows = 0
    matched_rows = 0

    for name in files:
        path = safe_log_path(name)
        if not path:
            continue
        fields = None
        with open(path, 'r', encoding='utf-8', errors='replace') as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                if line.startswith('#'):
                    if line.startswith('#Fields:'):
                        fields = line.split(':', 1)[1].strip().split()
                    continue
                if not fields:
                    continue
                parts = line.split(' ')
                if len(parts) != len(fields):
                    parse_errors += 1
                    continue
                total_rows += 1
                rec = dict(zip(fields, parts))
                date = rec.get('date')
                if not date:
                    continue
                if start_date and date < start_date:
                    continue
                if end_date and date > end_date:
                    continue
                matched_rows += 1

                # 拼时间戳，time 缺失时按 00:00:00 处理
                tstr = rec.get('time', '') or ''
                if len(tstr) < 8 or tstr == '-':
                    tstr = '00:00:00'
                ts = date + ' ' + tstr
                phase = 'before' if ts < pivot_str else 'after'

                cat = classify_url(rec.get('cs-uri-stem', '-'), group_by)
                if cat not in stats:
                    stats[cat] = {'before': _new_bucket(), 'after': _new_bucket()}
                b = stats[cat][phase]
                b['count'] += 1

                tt = rec.get('time-taken')
                if tt and tt != '-':
                    try:
                        t = int(tt)
                    except ValueError:
                        t = None
                    if t is not None:
                        b['time_sum'] += t
                        b['time_count'] += 1
                        b['times'].append(t)
                        if t > b['max']:
                            b['max'] = t
                        if t > 3000:
                            b['slow'] += 1

                st = rec.get('sc-status', '')
                if st and st[0] in '45':
                    b['errors'] += 1

    categories = []
    tb, ta = _new_bucket(), _new_bucket()
    for cat, ph in stats.items():
        fb = _finalize_bucket(ph['before'])
        fa = _finalize_bucket(ph['after'])
        categories.append({
            'name': cat,
            'before': fb,
            'after': fa,
            'delta': {
                'avg': _pct(fb['avg'], fa['avg']),
                'p95': _pct(fb['p95'], fa['p95']),
                'slow': _pct(fb['slow'], fa['slow']),
                'errorRate': _pct(fb['errorRate'], fa['errorRate']),
                'count': _pct(fb['count'], fa['count']),
            },
        })
        for key, total in (('before', tb), ('after', ta)):
            src = ph[key]
            total['count'] += src['count']
            total['time_sum'] += src['time_sum']
            total['time_count'] += src['time_count']
            total['times'].extend(src['times'])
            total['slow'] += src['slow']
            total['errors'] += src['errors']
            if src['max'] > total['max']:
                total['max'] = src['max']

    categories.sort(key=lambda x: -(x['before']['count'] + x['after']['count']))

    fb, fa = _finalize_bucket(tb), _finalize_bucket(ta)
    return {
        'ok': True,
        'pivot': pivot_str,
        'groupBy': group_by,
        'totalRows': total_rows,
        'matchedRows': matched_rows,
        'parseErrors': parse_errors,
        'categories': categories,
        'totals': {
            'before': fb,
            'after': fa,
            'delta': {
                'avg': _pct(fb['avg'], fa['avg']),
                'p95': _pct(fb['p95'], fa['p95']),
                'slow': _pct(fb['slow'], fa['slow']),
                'errorRate': _pct(fb['errorRate'], fa['errorRate']),
                'count': _pct(fb['count'], fa['count']),
            },
        },
    }

# ---------------- URL 耗时查询 ----------------

def url_query(files, pattern, match_mode='contains', match_target='path',
              limit=500, start_date=None, end_date=None):
    if not pattern:
        return {'ok': False, 'error': '请输入 URL'}

    pat = pattern.lower()
    all_times = []
    hourly = {}
    rows = []
    count = 0
    slow_count = 0
    total_rows = 0
    parse_errors = 0
    first_ts = None
    last_ts = None

    for name in files:
        path = safe_log_path(name)
        if not path:
            continue
        fields = None
        with open(path, 'r', encoding='utf-8', errors='replace') as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                if line.startswith('#'):
                    if line.startswith('#Fields:'):
                        fields = line.split(':', 1)[1].strip().split()
                    continue
                if not fields:
                    continue
                parts = line.split(' ')
                if len(parts) != len(fields):
                    parse_errors += 1
                    continue
                total_rows += 1
                rec = dict(zip(fields, parts))
                date = rec.get('date')
                if not date:
                    continue
                if start_date and date < start_date:
                    continue
                if end_date and date > end_date:
                    continue

                if match_target == 'full':
                    target = uri_full(rec)
                else:
                    target = rec.get('cs-uri-stem', '-')
                tl = target.lower()

                if match_mode == 'exact':
                    ok = (tl == pat)
                elif match_mode == 'prefix':
                    ok = tl.startswith(pat)
                else:
                    ok = (pat in tl)
                if not ok:
                    continue

                count += 1
                tstr = rec.get('time', '') or ''
                if len(tstr) < 8 or tstr == '-':
                    tstr = '00:00:00'
                ts = date + ' ' + tstr
                if first_ts is None or ts < first_ts:
                    first_ts = ts
                if last_ts is None or ts > last_ts:
                    last_ts = ts

                tt = rec.get('time-taken')
                t = None
                if tt and tt != '-':
                    try:
                        t = int(tt)
                    except ValueError:
                        t = None

                if t is not None:
                    all_times.append(t)
                    if t > 3000:
                        slow_count += 1
                    hk = date + ' ' + tstr[:2]
                    h = hourly.get(hk)
                    if h is None:
                        h = {'count': 0, 'sum': 0, 'max': 0, 'slow': 0}
                        hourly[hk] = h
                    h['count'] += 1
                    h['sum'] += t
                    if t > h['max']:
                        h['max'] = t
                    if t > 3000:
                        h['slow'] += 1

                rows.append({
                    'ts': ts,
                    'date': date,
                    'time': tstr,
                    'method': rec.get('cs-method', '-'),
                    'url': target,
                    'status': rec.get('sc-status', '-'),
                    'ip': rec.get('c-ip', '-'),
                    'time_taken': t if t is not None else '',
                    'ua': rec.get('cs(User-Agent)', '-'),
                })

    # 最近 N 条（按时间倒序）
    rows.sort(key=lambda x: x['ts'], reverse=True)
    recent = rows[:limit]

    # 分桶 & 分位数
    buckets = {label: 0 for _, _, label in TIME_BUCKETS}
    p50 = p90 = p95 = p99 = 0
    if all_times:
        for t in all_times:
            for lo, hi, label in TIME_BUCKETS:
                if t >= lo and (hi is None or t < hi):
                    buckets[label] += 1
                    break
        s = sorted(all_times)
        n = len(s)

        def pct(p):
            idx = min(n - 1, max(0, int(round(p * (n - 1)))))
            return s[idx]

        p50, p90, p95, p99 = pct(0.50), pct(0.90), pct(0.95), pct(0.99)

    hourly_series = []
    for k in sorted(hourly):
        h = hourly[k]
        hourly_series.append({
            'name': k,
            'count': h['count'],
            'avg': round(h['sum'] / h['count'], 1) if h['count'] else 0,
            'max': h['max'],
            'slow': h['slow'],
        })

    return {
        'ok': True,
        'pattern': pattern,
        'matchMode': match_mode,
        'matchTarget': match_target,
        'count': count,
        'slow': slow_count,
        'totalRows': total_rows,
        'parseErrors': parse_errors,
        'firstTime': first_ts or '',
        'lastTime': last_ts or '',
        'stats': {
            'avg': round(sum(all_times) / len(all_times), 1) if all_times else 0,
            'min': min(all_times) if all_times else 0,
            'max': max(all_times) if all_times else 0,
            'p50': p50, 'p90': p90, 'p95': p95, 'p99': p99,
            'timeCount': len(all_times),
        },
        'buckets': [{'name': label, 'value': buckets[label]} for _, _, label in TIME_BUCKETS],
        'hourly': hourly_series,
        'recent': recent,
    }

# ---------------- 状态码查询 ----------------

def status_query(files, status, match_mode='exact', url_filter='',
                 limit=500, start_date=None, end_date=None):
    status = (status or '').strip()
    if not status:
        return {'ok': False, 'error': '请输入状态码，例如 500'}

    if match_mode == 'class':
        head = status[0]

        def hit(s):
            return bool(s) and s[0] == head
    else:
        def hit(s):
            return s == status

    url_pat = (url_filter or '').strip().lower()

    all_status = Counter()
    sub_counter = Counter()
    combo_counter = Counter()
    url_counter = Counter()
    ip_counter = Counter()
    ua_counter = Counter()
    hourly = {}
    rows = []
    total_rows = 0
    matched = 0
    parse_errors = 0
    time_sum = 0
    time_count = 0
    time_max = 0
    slow_count = 0
    ips = set()

    for name in files:
        path = safe_log_path(name)
        if not path:
            continue
        fields = None
        with open(path, 'r', encoding='utf-8', errors='replace') as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                if line.startswith('#'):
                    if line.startswith('#Fields:'):
                        fields = line.split(':', 1)[1].strip().split()
                    continue
                if not fields:
                    continue
                parts = line.split(' ')
                if len(parts) != len(fields):
                    parse_errors += 1
                    continue
                total_rows += 1
                rec = dict(zip(fields, parts))
                date = rec.get('date')
                if not date:
                    continue
                if start_date and date < start_date:
                    continue
                if end_date and date > end_date:
                    continue

                sc = rec.get('sc-status', '-')
                all_status[sc] += 1

                if not hit(sc):
                    continue

                target = uri_full(rec)
                if url_pat and url_pat not in target.lower():
                    continue

                matched += 1
                tstr = rec.get('time', '') or ''
                if len(tstr) < 8 or tstr == '-':
                    tstr = '00:00:00'
                ts = date + ' ' + tstr

                sub = rec.get('sc-substatus', '-')
                win32 = rec.get('sc-win32-status', '-')
                if sub != '-' or win32 != '-':
                    sub_counter['子状态 ' + sub] += 1
                    combo_counter['%s %s %s' % (sc, sub, win32)] += 1

                ip = rec.get('c-ip', '-')
                if ip != '-':
                    ips.add(ip)
                ip_counter[ip] += 1
                url_counter[rec.get('cs-uri-stem', '-')] += 1
                ua_counter[rec.get('cs(User-Agent)', '-')] += 1

                tt = rec.get('time-taken')
                t = None
                if tt and tt != '-':
                    try:
                        t = int(tt)
                    except ValueError:
                        t = None
                if t is not None:
                    time_sum += t
                    time_count += 1
                    if t > time_max:
                        time_max = t
                    if t > 3000:
                        slow_count += 1

                hk = date + ' ' + tstr[:2]
                h = hourly.get(hk)
                if h is None:
                    h = {'count': 0, 'sum': 0, 'tc': 0}
                    hourly[hk] = h
                h['count'] += 1
                if t is not None:
                    h['sum'] += t
                    h['tc'] += 1

                rows.append({
                    'ts': ts,
                    'date': date,
                    'time': tstr,
                    'status': sc,
                    'substatus': sub,
                    'win32': win32,
                    'method': rec.get('cs-method', '-'),
                    'url': target,
                    'ip': ip,
                    'time_taken': t if t is not None else '',
                    'ua': rec.get('cs(User-Agent)', '-'),
                })

    rows.sort(key=lambda x: x['ts'], reverse=True)
    recent = rows[:limit]

    hourly_series = []
    for k in sorted(hourly):
        h = hourly[k]
        hourly_series.append({
            'name': k,
            'count': h['count'],
            'avg': round(h['sum'] / h['tc'], 1) if h['tc'] else 0,
        })

    def top(counter, n=20):
        return [{'name': k, 'value': v} for k, v in counter.most_common(n)]

    return {
        'ok': True,
        'status': status,
        'matchMode': match_mode,
        'urlFilter': url_filter,
        'count': matched,
        'totalRows': total_rows,
        'parseErrors': parse_errors,
        'uniqueIps': len(ips),
        'stats': {
            'avg': round(time_sum / time_count, 1) if time_count else 0,
            'max': time_max,
            'slow': slow_count,
        },
        'allStatus': top(all_status, 30),
        'subStatus': top(sub_counter, 20),
        'combo': top(combo_counter, 20),
        'topUrls': top(url_counter, 20),
        'topIps': top(ip_counter, 20),
        'topUas': top(ua_counter, 20),
        'hourly': hourly_series,
        'recent': recent,
    }

@app.route('/api/files')
def api_files():
    files = list_log_files()
    if files is None:
        return jsonify({'ok': False, 'error': f'日志目录不存在或不可访问: {LOG_DIR}'})
    return jsonify({'ok': True, 'dir': LOG_DIR, 'files': files})


@app.route('/api/analyze')
def api_analyze():
    files_arg = request.args.get('files', '').strip()
    if not files_arg:
        return jsonify({'ok': False, 'error': '未选择日志文件'})
    files = [x for x in files_arg.split(',') if x.strip()]
    start_date = request.args.get('start') or None
    end_date = request.args.get('end') or None
    try:
        result = analyze(files, start_date, end_date)
        return jsonify(result)
    except Exception as e:
        return jsonify({'ok': False, 'error': f'{type(e).__name__}: {e}'})

@app.route('/api/compare')
def api_compare():
    files_arg = request.args.get('files', '').strip()
    if not files_arg:
        return jsonify({'ok': False, 'error': '未选择日志文件'})
    files = [x for x in files_arg.split(',') if x.strip()]
    pivot = normalize_pivot(request.args.get('pivot'))
    group_by = request.args.get('groupBy', 'prefix1')
    if group_by not in ('prefix1', 'prefix2', 'ext', 'full'):
        group_by = 'prefix1'
    start_date = request.args.get('start') or None
    end_date = request.args.get('end') or None
    try:
        return jsonify(compare(files, pivot, group_by, start_date, end_date))
    except Exception as e:
        return jsonify({'ok': False, 'error': f'{type(e).__name__}: {e}'})

@app.route('/api/url')
def api_url():
    files_arg = request.args.get('files', '').strip()
    if not files_arg:
        return jsonify({'ok': False, 'error': '未选择日志文件'})
    files = [x for x in files_arg.split(',') if x.strip()]

    pattern = request.args.get('url', '').strip()
    if not pattern:
        return jsonify({'ok': False, 'error': '请输入 URL'})

    match_mode = request.args.get('matchMode', 'contains')
    if match_mode not in ('exact', 'prefix', 'contains'):
        match_mode = 'contains'
    match_target = request.args.get('matchTarget', 'path')
    if match_target not in ('path', 'full'):
        match_target = 'path'
    try:
        limit = int(request.args.get('limit', '500'))
    except ValueError:
        limit = 500
    limit = max(10, min(limit, 5000))

    start_date = request.args.get('start') or None
    end_date = request.args.get('end') or None
    try:
        return jsonify(url_query(files, pattern, match_mode, match_target,
                                 limit, start_date, end_date))
    except Exception as e:
        return jsonify({'ok': False, 'error': f'{type(e).__name__}: {e}'})

@app.route('/api/status')
def api_status():
    files_arg = request.args.get('files', '').strip()
    if not files_arg:
        return jsonify({'ok': False, 'error': '未选择日志文件'})
    files = [x for x in files_arg.split(',') if x.strip()]

    status = request.args.get('status', '500').strip()
    match_mode = request.args.get('matchMode', 'exact')
    if match_mode not in ('exact', 'class'):
        match_mode = 'exact'
    url_filter = request.args.get('url', '').strip()
    try:
        limit = int(request.args.get('limit', '500'))
    except ValueError:
        limit = 500
    limit = max(10, min(limit, 5000))

    start_date = request.args.get('start') or None
    end_date = request.args.get('end') or None
    try:
        return jsonify(status_query(files, status, match_mode, url_filter,
                                    limit, start_date, end_date))
    except Exception as e:
        return jsonify({'ok': False, 'error': f'{type(e).__name__}: {e}'})
        
@app.route('/')
def index():
    return Response(HTML_PAGE, mimetype='text/html')


HTML_PAGE = r"""<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>IIS 日志分析</title>
<script src="https://cdn.jsdelivr.net/npm/echarts@5.5.0/dist/echarts.min.js"></script>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: "Microsoft YaHei", Arial, sans-serif; background: #f4f6f9; color: #222; }
  header { background: #1f2d3d; color: #fff; padding: 14px 22px; }
  header h1 { margin: 0; font-size: 18px; font-weight: 600; }
  header span { color: #9fb0c3; font-size: 12px; margin-left: 10px; }
  .wrap { padding: 16px 22px 40px; }
  .toolbar { background: #fff; border-radius: 8px; padding: 14px; margin-bottom: 16px; box-shadow: 0 1px 3px rgba(0,0,0,.06); }
  .toolbar .row { display: flex; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
  .files { max-height: 190px; overflow: auto; border: 1px solid #e3e8ef; border-radius: 6px; padding: 8px; min-width: 420px; flex: 1; }
  .files label { display: flex; align-items: center; gap: 8px; padding: 3px 4px; font-size: 13px; cursor: pointer; }
  .files label:hover { background: #f2f6fc; }
  .files .meta { color: #888; font-size: 12px; margin-left: auto; white-space: nowrap; }
  .controls { display: flex; flex-direction: column; gap: 10px; }
  .controls .line { display: flex; gap: 8px; align-items: center; font-size: 13px; }
  input[type=date], input[type=datetime-local], select { padding: 5px 8px; border: 1px solid #ccd4e0; border-radius: 5px; background: #fff; }
  button { padding: 8px 18px; border: none; border-radius: 6px; background: #2f6fed; color: #fff; font-size: 14px; cursor: pointer; }
  button:hover { background: #245bd0; }
  button:disabled { background: #9ab4ec; cursor: not-allowed; }
  button.ghost { background: #eef2f9; color: #2f6fed; }
  button.ghost:hover { background: #e0e8f7; }
  .main-tabs { display: flex; gap: 8px; margin-bottom: 16px; }
  .main-tabs button { padding: 9px 22px; border-radius: 8px 8px 0 0; background: #e8eef7; color: #4a5a72; }
  .main-tabs button.active { background: #2f6fed; color: #fff; }
  .cmp-config { background: #fff; border-radius: 8px; padding: 14px; margin-bottom: 16px; box-shadow: 0 1px 3px rgba(0,0,0,.06); }
  .cmp-config .line { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 13px; margin-bottom: 8px; }
  .warn { color: #b7791f; font-size: 12px; }
  .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 16px; }
  .card-kpi { background: #fff; border-radius: 8px; padding: 14px; box-shadow: 0 1px 3px rgba(0,0,0,.06); }
  .card-kpi .k { color: #7b8794; font-size: 12px; }
  .card-kpi .v { font-size: 20px; font-weight: 600; margin-top: 6px; }
  .card-kpi .v.bad { color: #d64545; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
  @media (max-width: 1000px) { .grid { grid-template-columns: 1fr; } }
  .card { background: #fff; border-radius: 8px; padding: 14px; box-shadow: 0 1px 3px rgba(0,0,0,.06); margin-bottom: 16px; }
  .card h3 { margin: 0 0 10px; font-size: 14px; font-weight: 600; color: #333; display: flex; align-items: center; gap: 10px; }
  .card h3 .sub { color: #9aa5b1; font-weight: normal; font-size: 12px; }
  .chart { width: 100%; height: 300px; }
  .tabs { margin-left: auto; display: flex; gap: 6px; }
  .tabs button { padding: 3px 10px; font-size: 12px; background: #eef2f9; color: #2f6fed; }
  .tabs button.active { background: #2f6fed; color: #fff; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { padding: 7px 8px; text-align: left; border-bottom: 1px solid #eef1f5; vertical-align: top; }
  th { background: #f7f9fc; color: #5b6776; font-weight: 600; position: sticky; top: 0; }
  tr:hover td { background: #fafcff; }
  .ell { max-width: 420px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .badge { display: inline-block; padding: 1px 7px; border-radius: 10px; font-size: 11.5px; }
  .b2 { background: #e6f6ec; color: #1e8e4a; }
  .b3 { background: #eef2f9; color: #4a6fa5; }
  .b4 { background: #fff4e0; color: #b7791f; }
  .b5 { background: #fdeaea; color: #d64545; }
  .empty { color: #9aa5b1; padding: 18px; text-align: center; font-size: 13px; }
  .hint { color: #7b8794; font-size: 12px; margin-top: 6px; }
  .err { background: #fdeaea; color: #b23b3b; padding: 10px 14px; border-radius: 6px; margin-bottom: 16px; }
  .scroll { max-height: 420px; overflow: auto; }
  table.cmp { font-size: 12px; }
  table.cmp th, table.cmp td { padding: 6px; text-align: right; white-space: nowrap; }
  table.cmp th:first-child, table.cmp td:first-child { text-align: left; max-width: 260px; overflow: hidden; text-overflow: ellipsis; }
  table.cmp th { background: #eef2f9; }
  .trend-up { color: #d64545; }
  .trend-down { color: #1e8e4a; }
  .trend-flat { color: #999; }
</style>
</head>
<body>
<header>
  <h1>IIS 日志分析 <span id="dirLabel"></span></h1>
</header>
<div class="wrap">
  <div id="errorBox"></div>

  <div class="toolbar">
    <div class="row">
      <div class="files" id="fileList"><div class="empty">加载中...</div></div>
      <div class="controls">
        <div class="line">
          <span>日期范围</span>
          <input type="date" id="startDate">
          <span>~</span>
          <input type="date" id="endDate">
        </div>
        <div class="line">
          <button class="ghost" onclick="loadFiles()">刷新文件</button>
          <button id="btnRun" onclick="runCurrent()">开始分析</button>
        </div>
        <div class="hint" id="statusHint">默认勾选最近 5 个文件。文件很大时分析会较慢，请耐心等待。</div>
      </div>
    </div>
  </div>

<div class="main-tabs">
  <button data-view="overview" class="active" onclick="switchView('overview')">概览分析</button>
  <button data-view="compare" onclick="switchView('compare')">优化前后对比</button>
  <button data-view="url" onclick="switchView('url')">URL 耗时查询</button>
  <button data-view="status" onclick="switchView('status')">状态码查询</button>
</div>

  <!-- ===================== 概览视图 ===================== -->
  <div id="view-overview">
    <div class="cards" id="kpis"></div>
    <div class="grid">
      <div class="card"><h3>状态码分布</h3><div id="chart-status" class="chart"></div></div>
      <div class="card">
        <h3>请求趋势
          <div class="tabs">
            <button id="tabHour" onclick="switchTimeline('hourly')">按小时</button>
            <button id="tabDay" class="active" onclick="switchTimeline('daily')">按天</button>
          </div>
        </h3>
        <div id="chart-timeline" class="chart"></div>
      </div>
      <div class="card"><h3>响应时间分布 <span class="sub">(time-taken)</span></h3><div id="chart-time" class="chart"></div></div>
      <div class="card"><h3>请求方法</h3><div id="chart-method" class="chart"></div></div>
    </div>
    <div class="grid">
      <div class="card"><h3>Top URL</h3><div id="chart-url" class="chart"></div></div>
      <div class="card"><h3>Top 客户端 IP</h3><div id="chart-ip" class="chart"></div></div>
    </div>
    <div class="card"><h3>慢请求 Top 50 <span class="sub">(time-taken 降序)</span></h3><div id="slowTable" class="scroll"><div class="empty">尚未分析</div></div></div>
    <div class="card"><h3>最近错误请求 <span class="sub">(4xx / 5xx)</span></h3><div id="errorTable" class="scroll"><div class="empty">尚未分析</div></div></div>
    <div class="card"><h3>Top User-Agent</h3><div id="uaTable" class="scroll"><div class="empty">尚未分析</div></div></div>
  </div>

  <!-- ===================== 对比视图 ===================== -->
  <div id="view-compare" style="display:none">
    <div class="cmp-config">
      <div class="line">
        <span>分界点 (UTC)</span>
        <input type="datetime-local" id="pivotTime" value="2026-11-17T23:00">
        <span>分类方式</span>
        <select id="groupBy">
          <option value="prefix1">URL 第一段（/api、/static …）</option>
          <option value="prefix2">URL 前两段（/api/users …）</option>
          <option value="ext">文件扩展名（.aspx、.js …）</option>
          <option value="full">完整路径</option>
        </select>
      </div>
      <div class="warn">注意：IIS 日志时间为 UTC。若你的发布时间是北京时间 23:00，请填 15:00；若日志里本来就是 23:00，保持默认即可。</div>
    </div>

    <div class="cards" id="cmpKpis"></div>

    <div class="grid">
      <div class="card"><h3>各分类平均响应时间（ms）</h3><div id="chart-cmp-avg" class="chart"></div></div>
      <div class="card"><h3>各分类 P95 响应时间（ms）</h3><div id="chart-cmp-p95" class="chart"></div></div>
      <div class="card"><h3>各分类请求数</h3><div id="chart-cmp-count" class="chart"></div></div>
      <div class="card"><h3>各分类慢请求数（&gt;3s）</h3><div id="chart-cmp-slow" class="chart"></div></div>
    </div>

    <div class="card">
      <h3>分类明细对比 <span class="sub">按前+后请求数降序</span></h3>
      <div id="compareTable" class="scroll"><div class="empty">尚未对比</div></div>
      
    </div>
  </div>
    <!-- ===================== URL 耗时查询 ===================== -->
  <div id="view-url" style="display:none">
    <div class="cmp-config">
      <div class="line">
        <span>URL</span>
        <input type="text" id="urlPattern" placeholder="例如 /api/users 或 /Product/Detail.aspx"
               style="width:340px;padding:5px 8px;border:1px solid #ccd4e0;border-radius:5px">
        <span>匹配方式</span>
        <select id="urlMatchMode">
          <option value="contains">包含</option>
          <option value="prefix">前缀</option>
          <option value="exact">精确</option>
        </select>
        <span>匹配对象</span>
        <select id="urlMatchTarget">
          <option value="path">路径 (cs-uri-stem)</option>
          <option value="full">完整 URL（含查询串）</option>
        </select>
        <span>最近条数</span>
        <input type="number" id="urlLimit" value="500" min="10" max="5000"
               style="width:90px;padding:5px 8px;border:1px solid #ccd4e0;border-radius:5px">
      </div>
      <div class="hint">匹配不区分大小写；统计和分布基于所有匹配请求，下方表格只显示最近 N 条。</div>
    </div>

    <div class="cards" id="urlKpis"></div>

    <div class="grid">
      <div class="card"><h3>耗时分布 <span class="sub">(time-taken)</span></h3><div id="chart-url-bucket" class="chart"></div></div>
      <div class="card"><h3>按小时：平均 / 最大耗时</h3><div id="chart-url-hourly" class="chart"></div></div>
    </div>

    <div class="card">
      <h3>最近请求明细 <span class="sub">按时间倒序</span></h3>
      <div id="urlRecentTable" class="scroll"><div class="empty">尚未查询</div></div>
    </div>
  </div>

    <!-- ===================== 状态码查询 ===================== -->
  <div id="view-status" style="display:none">
    <div class="cmp-config">
      <div class="line">
        <span>状态码</span>
        <input type="text" id="statusCode" value="500" placeholder="500 / 502 / 5"
               style="width:100px;padding:5px 8px;border:1px solid #ccd4e0;border-radius:5px">
        <span>匹配方式</span>
        <select id="statusMatchMode">
          <option value="exact">精确（只看这个状态码）</option>
          <option value="class">同类别（5 表示所有 5xx）</option>
        </select>
        <span>URL 过滤</span>
        <input type="text" id="statusUrlFilter" placeholder="可选，例如 /api/"
               style="width:220px;padding:5px 8px;border:1px solid #ccd4e0;border-radius:5px">
        <span>最近条数</span>
        <input type="number" id="statusLimit" value="500" min="10" max="5000"
               style="width:90px;padding:5px 8px;border:1px solid #ccd4e0;border-radius:5px">
      </div>
      <div class="hint">
        500 排查看 <b>子状态码</b> 和 <b>win32 状态码</b>：例如 IIS 的 <code>500 0 64</code>（应用池被回收）、
        <code>500 19 0</code>（配置错误）、<code>500 0 0</code>（应用内部异常）含义完全不同。
        下方「错误组合 Top」会直接列出这些组合。
      </div>
    </div>

    <div class="cards" id="statusKpis"></div>

    <div class="grid">
      <div class="card"><h3>全部状态码分布</h3><div id="chart-st-all" class="chart"></div></div>
      <div class="card"><h3>错误组合 Top <span class="sub">(status + substatus + win32)</span></h3><div id="chart-st-combo" class="chart"></div></div>
      <div class="card"><h3>按小时：数量 / 平均耗时</h3><div id="chart-st-hourly" class="chart"></div></div>
      <div class="card"><h3>Top URL</h3><div id="chart-st-url" class="chart"></div></div>
      <div class="card"><h3>Top 客户端 IP</h3><div id="chart-st-ip" class="chart"></div></div>
      <div class="card"><h3>Top User-Agent</h3><div id="chart-st-ua" class="chart"></div></div>
    </div>

    <div class="card">
      <h3>匹配请求明细 <span class="sub">按时间倒序</span></h3>
      <div id="statusRecentTable" class="scroll"><div class="empty">尚未查询</div></div>
    </div>
  </div>
</div>

<script>
let CHARTS = {};
let LAST_DATA = null;
let LAST_CMP = null;
let CURRENT_VIEW = 'overview';

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function fmtBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1024 / 1024).toFixed(1) + ' MB';
}
function badge(status) {
  const s = String(status || '');
  let cls = 'b3';
  if (s[0] === '2') cls = 'b2';
  else if (s[0] === '4') cls = 'b4';
  else if (s[0] === '5') cls = 'b5';
  return '<span class="badge ' + cls + '">' + esc(s) + '</span>';
}

/* ---------------- 文件列表 ---------------- */
async function loadFiles() {
  const box = document.getElementById('fileList');
  box.innerHTML = '<div class="empty">加载中...</div>';
  try {
    const r = await fetch('/api/files');
    const j = await r.json();
    if (!j.ok) { box.innerHTML = '<div class="empty">' + esc(j.error || '加载失败') + '</div>'; return; }
    document.getElementById('dirLabel').textContent = j.dir;
    if (!j.files.length) { box.innerHTML = '<div class="empty">目录下没有 .log 文件</div>'; return; }
    box.innerHTML = j.files.map(function (f, i) {
      const checked = i < 5 ? 'checked' : '';
      return '<label><input type="checkbox" value="' + esc(f.name) + '" ' + checked + '>' +
        '<span>' + esc(f.name) + '</span>' +
        '<span class="meta">' + fmtBytes(f.size) + ' · ' + esc(f.mtime) + '</span></label>';
    }).join('');
  } catch (e) {
    box.innerHTML = '<div class="empty">' + esc(e.message) + '</div>';
  }
}

function selectedFiles() {
  return Array.from(document.querySelectorAll('#fileList input[type=checkbox]:checked'))
    .map(function (x) { return x.value; });
}

/* ---------------- 视图切换 ---------------- */
function switchView(v) {
  CURRENT_VIEW = v;
  document.querySelectorAll('.main-tabs button').forEach(function (b) {
    b.classList.toggle('active', b.dataset.view === v);
  });
  document.getElementById('view-overview').style.display = v === 'overview' ? '' : 'none';
  document.getElementById('view-compare').style.display = v === 'compare' ? '' : 'none';
  document.getElementById('view-url').style.display = v === 'url' ? '' : 'none';
  document.getElementById('view-status').style.display = v === 'status' ? '' : 'none';
  document.getElementById('btnRun').textContent =
    v === 'overview' ? '开始分析' :
    v === 'compare' ? '开始对比' :
    v === 'url' ? '开始查询' : '开始查询';
  setTimeout(function () { Object.values(CHARTS).forEach(function (c) { c.resize(); }); }, 60);
}

function runCurrent() {
  if (CURRENT_VIEW === 'overview') runAnalyze();
  else if (CURRENT_VIEW === 'compare') runCompare();
  else if (CURRENT_VIEW === 'url') runUrlQuery();
  else runStatusQuery();
}

/* ---------------- 概览 ---------------- */
async function runAnalyze() {
  const files = selectedFiles();
  if (!files.length) { alert('请至少勾选一个日志文件'); return; }
  const start = document.getElementById('startDate').value || '';
  const end = document.getElementById('endDate').value || '';
  const btn = document.getElementById('btnRun');
  const hint = document.getElementById('statusHint');
  btn.disabled = true;
  hint.textContent = '正在解析 ' + files.length + ' 个文件，请稍候...';
  const t0 = Date.now();
  try {
    const url = '/api/analyze?files=' + encodeURIComponent(files.join(',')) +
      '&start=' + encodeURIComponent(start) + '&end=' + encodeURIComponent(end);
    const r = await fetch(url);
    const j = await r.json();
    if (!j.ok) {
      document.getElementById('errorBox').innerHTML = '<div class="err">' + esc(j.error || '分析失败') + '</div>';
      return;
    }
    document.getElementById('errorBox').innerHTML = '';
    LAST_DATA = j;
    render(j);
    hint.textContent = '分析完成，用时 ' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒，解析失败行 ' + j.parse_errors;
  } catch (e) {
    document.getElementById('errorBox').innerHTML = '<div class="err">' + esc(e.message) + '</div>';
    hint.textContent = '分析失败';
  } finally { btn.disabled = false; }
}

function render(d) {
  const s = d.summary;
  document.getElementById('kpis').innerHTML = [
    ['总请求数', s.total.toLocaleString(), ''],
    ['独立 IP', s.unique_ips.toLocaleString(), ''],
    ['平均响应时间', s.avg_time + ' ms', ''],
    ['最大响应时间', s.max_time + ' ms', s.max_time > 3000 ? 'bad' : ''],
    ['慢请求 (>3s)', s.slow_count.toLocaleString(), s.slow_count > 0 ? 'bad' : ''],
    ['错误率', s.error_rate + '%', s.error_rate > 5 ? 'bad' : ''],
  ].map(function (x) {
    return '<div class="card-kpi"><div class="k">' + x[0] + '</div><div class="v ' + x[2] + '">' + x[1] + '</div></div>';
  }).join('');

  chartPie('chart-status', '状态码', d.status);
  chartBarH('chart-url', 'Top URL', d.top_urls.slice(0, 12));
  chartBarH('chart-ip', 'Top IP', d.top_ips.slice(0, 12));
  chartBar('chart-time', '响应时间分布', d.time_buckets);
  chartPie('chart-method', '请求方法', d.methods);

  const tl = d.timeline;
  const useHour = tl.daily.length <= 1 && tl.hourly.length <= 72;
  switchTimeline(useHour ? 'hourly' : 'daily', true);

  renderSlow(d.slow_requests);
  renderErrors(d.recent_errors);
  renderUA(d.top_uas);
}

function getChart(id) {
  const el = document.getElementById(id);
  if (!CHARTS[id]) CHARTS[id] = echarts.init(el);
  return CHARTS[id];
}
function chartPie(id, name, data) {
  const c = getChart(id);
  c.setOption({
    tooltip: { trigger: 'item', formatter: '{b}<br/>{c} ({d}%)' },
    legend: { type: 'scroll', orient: 'vertical', right: 6, top: 10, bottom: 10, textStyle: { fontSize: 11 } },
    series: [{ name: name, type: 'pie', radius: ['42%', '68%'], center: ['38%', '52%'],
      avoidLabelOverlap: true, label: { show: false },
      data: data.map(function (x) { return { name: x.name, value: x.value }; }) }]
  }, true);
  c.resize();
}
function chartBar(id, name, data) {
  const c = getChart(id);
  c.setOption({
    grid: { left: 50, right: 20, top: 20, bottom: 40 },
    tooltip: { trigger: 'axis' },
    xAxis: { type: 'category', data: data.map(function (x) { return x.name; }), axisLabel: { fontSize: 11, interval: 0 } },
    yAxis: { type: 'value' },
    series: [{ name: name, type: 'bar', barMaxWidth: 46,
      itemStyle: { color: '#2f6fed', borderRadius: [4, 4, 0, 0] },
      data: data.map(function (x) { return x.value; }) }]
  }, true);
  c.resize();
}
function chartBarH(id, name, data) {
  const c = getChart(id);
  const rev = data.slice().reverse();
  c.setOption({
    grid: { left: 10, right: 40, top: 10, bottom: 10, containLabel: true },
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    xAxis: { type: 'value' },
    yAxis: { type: 'category',
      data: rev.map(function (x) { return x.name.length > 42 ? x.name.slice(0, 42) + '…' : x.name; }),
      axisLabel: { fontSize: 11 } },
    series: [{ name: name, type: 'bar', barMaxWidth: 18,
      itemStyle: { color: '#36b37e', borderRadius: [0, 4, 4, 0] },
      data: rev.map(function (x) { return x.value; }),
      label: { show: true, position: 'right', fontSize: 11 } }]
  }, true);
  c.resize();
}
function switchTimeline(kind, silent) {
  if (!LAST_DATA) return;
  document.getElementById('tabHour').classList.toggle('active', kind === 'hourly');
  document.getElementById('tabDay').classList.toggle('active', kind === 'daily');
  const data = LAST_DATA.timeline[kind] || [];
  const c = getChart('chart-timeline');
  c.setOption({
    grid: { left: 50, right: 20, top: 20, bottom: 50 },
    tooltip: { trigger: 'axis' },
    xAxis: { type: 'category', data: data.map(function (x) { return x.name; }),
      axisLabel: { fontSize: 11, rotate: data.length > 12 ? 40 : 0 } },
    yAxis: { type: 'value' },
    series: [{ type: 'line', smooth: true, symbolSize: 5, showSymbol: data.length <= 60,
      areaStyle: { opacity: 0.15 }, itemStyle: { color: '#2f6fed' },
      lineStyle: { width: 2 }, data: data.map(function (x) { return x.value; }) }]
  }, true);
  c.resize();
}
function renderSlow(rows) {
  const box = document.getElementById('slowTable');
  if (!rows.length) { box.innerHTML = '<div class="empty">没有慢请求</div>'; return; }
  box.innerHTML = '<table><thead><tr><th>#</th><th>耗时(ms)</th><th>时间</th><th>方法</th><th>URL</th><th>状态</th><th>IP</th><th>UA</th></tr></thead><tbody>' +
    rows.map(function (r, i) {
      return '<tr><td>' + (i + 1) + '</td><td><b>' + r.time_taken + '</b></td>' +
        '<td>' + esc(r.date + ' ' + r.time) + '</td><td>' + esc(r.method) + '</td>' +
        '<td class="ell" title="' + esc(r.url) + '">' + esc(r.url) + '</td>' +
        '<td>' + badge(r.status) + '</td><td>' + esc(r.ip) + '</td>' +
        '<td class="ell" title="' + esc(r.ua) + '">' + esc(r.ua) + '</td></tr>';
    }).join('') + '</tbody></table>';
}
function renderErrors(rows) {
  const box = document.getElementById('errorTable');
  if (!rows.length) { box.innerHTML = '<div class="empty">没有 4xx/5xx 请求</div>'; return; }
  box.innerHTML = '<table><thead><tr><th>时间</th><th>状态</th><th>方法</th><th>URL</th><th>IP</th><th>耗时(ms)</th><th>UA</th></tr></thead><tbody>' +
    rows.map(function (r) {
      return '<tr><td>' + esc(r.date + ' ' + r.time) + '</td>' +
        '<td>' + badge(r.status) + '</td><td>' + esc(r.method) + '</td>' +
        '<td class="ell" title="' + esc(r.url) + '">' + esc(r.url) + '</td>' +
        '<td>' + esc(r.ip) + '</td><td>' + esc(r.time_taken) + '</td>' +
        '<td class="ell" title="' + esc(r.ua) + '">' + esc(r.ua) + '</td></tr>';
    }).join('') + '</tbody></table>';
}
function renderUA(rows) {
  const box = document.getElementById('uaTable');
  if (!rows.length) { box.innerHTML = '<div class="empty">没有数据</div>'; return; }
  const total = rows.reduce(function (a, b) { return a + b.value; }, 0);
  box.innerHTML = '<table><thead><tr><th>#</th><th>次数</th><th>占比</th><th>User-Agent</th></tr></thead><tbody>' +
    rows.map(function (r, i) {
      const pct = total ? (r.value * 100 / total).toFixed(1) : 0;
      return '<tr><td>' + (i + 1) + '</td><td>' + r.value + '</td><td>' + pct + '%</td>' +
        '<td class="ell" title="' + esc(r.name) + '">' + esc(r.name) + '</td></tr>';
    }).join('') + '</tbody></table>';
}

/* ---------------- 对比 ---------------- */
function fmtDelta(v, lowerBetter) {
  if (v === null || v === undefined) return '<span class="trend-flat">—</span>';
  if (v === 0) return '<span class="trend-flat">0%</span>';
  const good = lowerBetter ? v < 0 : v > 0;
  const cls = good ? 'trend-down' : 'trend-up';
  const arrow = v > 0 ? '▲' : '▼';
  return '<span class="' + cls + '">' + arrow + Math.abs(v) + '%</span>';
}

async function runCompare() {
  const files = selectedFiles();
  if (!files.length) { alert('请至少勾选一个日志文件'); return; }
  const start = document.getElementById('startDate').value || '';
  const end = document.getElementById('endDate').value || '';
  const pivot = document.getElementById('pivotTime').value || '';
  const groupBy = document.getElementById('groupBy').value || 'prefix1';
  const btn = document.getElementById('btnRun');
  const hint = document.getElementById('statusHint');
  btn.disabled = true;
  hint.textContent = '正在对比 ' + files.length + ' 个文件...';
  const t0 = Date.now();
  try {
    const url = '/api/compare?files=' + encodeURIComponent(files.join(',')) +
      '&start=' + encodeURIComponent(start) + '&end=' + encodeURIComponent(end) +
      '&pivot=' + encodeURIComponent(pivot) + '&groupBy=' + encodeURIComponent(groupBy);
    const r = await fetch(url);
    const j = await r.json();
    if (!j.ok) {
      document.getElementById('errorBox').innerHTML = '<div class="err">' + esc(j.error || '对比失败') + '</div>';
      return;
    }
    document.getElementById('errorBox').innerHTML = '';
    LAST_CMP = j;
    renderCompare(j);
    hint.textContent = '对比完成，用时 ' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒，匹配行 ' +
      j.matchedRows + ' / 总行 ' + j.totalRows;
  } catch (e) {
    document.getElementById('errorBox').innerHTML = '<div class="err">' + esc(e.message) + '</div>';
    hint.textContent = '对比失败';
  } finally { btn.disabled = false; }
}

function renderCompare(d) {
  const tb = d.totals.before, ta = d.totals.after, td = d.totals.delta;
  document.getElementById('cmpKpis').innerHTML = [
    ['请求数', tb.count.toLocaleString() + ' → ' + ta.count.toLocaleString(), fmtDelta(td.count, false)],
    ['平均响应时间', tb.avg + ' → ' + ta.avg + ' ms', fmtDelta(td.avg, true)],
    ['P95 响应时间', tb.p95 + ' → ' + ta.p95 + ' ms', fmtDelta(td.p95, true)],
    ['慢请求 (>3s)', tb.slow.toLocaleString() + ' → ' + ta.slow.toLocaleString(), fmtDelta(td.slow, true)],
    ['错误率', tb.errorRate + '% → ' + ta.errorRate + '%', fmtDelta(td.errorRate, true)],
    ['分类数', d.categories.length, ''],
  ].map(function (x) {
    return '<div class="card-kpi"><div class="k">' + x[0] + '</div><div class="v">' + x[1] + '</div>' +
      '<div class="k" style="margin-top:4px">' + x[2] + '</div></div>';
  }).join('');

  const cats = d.categories.slice(0, 25);
  chartCompareBar('chart-cmp-avg', cats, function (c) { return c.before.avg; }, function (c) { return c.after.avg; });
  chartCompareBar('chart-cmp-p95', cats, function (c) { return c.before.p95; }, function (c) { return c.after.p95; });
  chartCompareBar('chart-cmp-count', cats, function (c) { return c.before.count; }, function (c) { return c.after.count; });
  chartCompareBar('chart-cmp-slow', cats, function (c) { return c.before.slow; }, function (c) { return c.after.slow; });

  renderCompareTable(d.categories);
}

function chartCompareBar(id, cats, getBefore, getAfter) {
  const c = getChart(id);
  const names = cats.map(function (x) { return x.name.length > 26 ? x.name.slice(0, 26) + '…' : x.name; });
  c.setOption({
    grid: { left: 60, right: 20, top: 36, bottom: 95 },
    tooltip: { trigger: 'axis' },
    legend: { top: 0, data: ['优化前', '优化后'] },
    xAxis: { type: 'category', data: names, axisLabel: { rotate: 38, fontSize: 11, interval: 0 } },
    yAxis: { type: 'value' },
    series: [
      { name: '优化前', type: 'bar', barMaxWidth: 22, itemStyle: { color: '#f0a020' },
        data: cats.map(getBefore) },
      { name: '优化后', type: 'bar', barMaxWidth: 22, itemStyle: { color: '#2f6fed' },
        data: cats.map(getAfter) },
    ]
  }, true);
  c.resize();
}

function renderCompareTable(cats) {
  const box = document.getElementById('compareTable');
  if (!cats.length) { box.innerHTML = '<div class="empty">没有数据</div>'; return; }
  const head = '<thead><tr>' +
    '<th>分类</th>' +
    '<th>前请求</th><th>后请求</th><th>请求变化</th>' +
    '<th>前平均ms</th><th>后平均ms</th><th>平均变化</th>' +
    '<th>前P95</th><th>后P95</th><th>P95变化</th>' +
    '<th>前慢请求</th><th>后慢请求</th><th>慢请求变化</th>' +
    '<th>前错误率</th><th>后错误率</th><th>错误率变化</th>' +
    '</tr></thead>';
  const rows = cats.slice(0, 500).map(function (c) {
    const b = c.before, a = c.after, d = c.delta;
    return '<tr>' +
      '<td title="' + esc(c.name) + '">' + esc(c.name) + '</td>' +
      '<td>' + b.count + '</td><td>' + a.count + '</td><td>' + fmtDelta(d.count, false) + '</td>' +
      '<td>' + b.avg + '</td><td>' + a.avg + '</td><td>' + fmtDelta(d.avg, true) + '</td>' +
      '<td>' + b.p95 + '</td><td>' + a.p95 + '</td><td>' + fmtDelta(d.p95, true) + '</td>' +
      '<td>' + b.slow + '</td><td>' + a.slow + '</td><td>' + fmtDelta(d.slow, true) + '</td>' +
      '<td>' + b.errorRate + '%</td><td>' + a.errorRate + '%</td><td>' + fmtDelta(d.errorRate, true) + '</td>' +
      '</tr>';
  }).join('');
  box.innerHTML = '<table class="cmp">' + head + '<tbody>' + rows + '</tbody></table>';
}

/* ---------------- URL 耗时查询 ---------------- */
async function runUrlQuery() {
  const files = selectedFiles();
  if (!files.length) { alert('请至少勾选一个日志文件'); return; }
  const pattern = (document.getElementById('urlPattern').value || '').trim();
  if (!pattern) { alert('请输入 URL'); return; }

  const matchMode = document.getElementById('urlMatchMode').value || 'contains';
  const matchTarget = document.getElementById('urlMatchTarget').value || 'path';
  const limit = document.getElementById('urlLimit').value || 500;
  const start = document.getElementById('startDate').value || '';
  const end = document.getElementById('endDate').value || '';

  const btn = document.getElementById('btnRun');
  const hint = document.getElementById('statusHint');
  btn.disabled = true;
  hint.textContent = '正在查询 "' + pattern + '" ...';
  const t0 = Date.now();
  try {
    const url = '/api/url?files=' + encodeURIComponent(files.join(',')) +
      '&url=' + encodeURIComponent(pattern) +
      '&matchMode=' + encodeURIComponent(matchMode) +
      '&matchTarget=' + encodeURIComponent(matchTarget) +
      '&limit=' + encodeURIComponent(limit) +
      '&start=' + encodeURIComponent(start) + '&end=' + encodeURIComponent(end);
    const r = await fetch(url);
    const j = await r.json();
    if (!j.ok) {
      document.getElementById('errorBox').innerHTML =
        '<div class="err">' + esc(j.error || '查询失败') + '</div>';
      return;
    }
    document.getElementById('errorBox').innerHTML = '';
    renderUrlQuery(j);
    hint.textContent = '查询完成，用时 ' + ((Date.now() - t0) / 1000).toFixed(1) +
      ' 秒，匹配 ' + j.count + ' 条 / 总行 ' + j.totalRows;
  } catch (e) {
    document.getElementById('errorBox').innerHTML = '<div class="err">' + esc(e.message) + '</div>';
    hint.textContent = '查询失败';
  } finally {
    btn.disabled = false;
  }
}

function renderUrlQuery(d) {
  const s = d.stats;
  document.getElementById('urlKpis').innerHTML = [
    ['匹配请求数', d.count.toLocaleString(), ''],
    ['平均耗时', s.avg + ' ms', ''],
    ['P50', s.p50 + ' ms', ''],
    ['P90', s.p90 + ' ms', ''],
    ['P95', s.p95 + ' ms', s.p95 > 3000 ? 'bad' : ''],
    ['P99', s.p99 + ' ms', s.p99 > 10000 ? 'bad' : ''],
    ['最小 / 最大', s.min + ' / ' + s.max + ' ms', ''],
    ['慢请求 (>3s)', d.slow.toLocaleString(), d.slow > 0 ? 'bad' : ''],
    ['时间范围', (d.firstTime || '—') + ' ~ ' + (d.lastTime || '—'), ''],
  ].map(function (x) {
    return '<div class="card-kpi"><div class="k">' + x[0] + '</div>' +
      '<div class="v ' + x[2] + '" style="font-size:18px">' + esc(String(x[1])) + '</div></div>';
  }).join('');

  chartBar('chart-url-bucket', '耗时分布', d.buckets);

  const c = getChart('chart-url-hourly');
  const hourly = d.hourly;
  c.setOption({
    grid: { left: 55, right: 20, top: 36, bottom: 60 },
    tooltip: { trigger: 'axis' },
    legend: { top: 0, data: ['平均耗时ms', '最大耗时ms', '请求数'] },
    xAxis: {
      type: 'category',
      data: hourly.map(function (x) { return x.name; }),
      axisLabel: { fontSize: 11, rotate: hourly.length > 12 ? 40 : 0 }
    },
    yAxis: [
      { type: 'value', name: 'ms' },
      { type: 'value', name: '次', splitLine: { show: false } }
    ],
    series: [
      { name: '平均耗时ms', type: 'line', smooth: true, symbolSize: 5,
        itemStyle: { color: '#2f6fed' },
        data: hourly.map(function (x) { return x.avg; }) },
      { name: '最大耗时ms', type: 'line', smooth: true, symbolSize: 5,
        itemStyle: { color: '#d64545' },
        data: hourly.map(function (x) { return x.max; }) },
      { name: '请求数', type: 'bar', yAxisIndex: 1, barMaxWidth: 18,
        itemStyle: { color: 'rgba(54,179,126,0.45)' },
        data: hourly.map(function (x) { return x.count; }) }
    ]
  }, true);
  c.resize();

  renderUrlRecent(d.recent);
}

function renderUrlRecent(rows) {
  const box = document.getElementById('urlRecentTable');
  if (!rows.length) { box.innerHTML = '<div class="empty">没有匹配的请求</div>'; return; }
  box.innerHTML = '<table><thead><tr>' +
    '<th>#</th><th>时间</th><th>耗时(ms)</th><th>方法</th><th>URL</th>' +
    '<th>状态</th><th>IP</th><th>UA</th></tr></thead><tbody>' +
    rows.map(function (r, i) {
      return '<tr>' +
        '<td>' + (i + 1) + '</td>' +
        '<td>' + esc(r.date + ' ' + r.time) + '</td>' +
        '<td><b>' + (r.time_taken === '' ? '-' : r.time_taken) + '</b></td>' +
        '<td>' + esc(r.method) + '</td>' +
        '<td class="ell" title="' + esc(r.url) + '">' + esc(r.url) + '</td>' +
        '<td>' + badge(r.status) + '</td>' +
        '<td>' + esc(r.ip) + '</td>' +
        '<td class="ell" title="' + esc(r.ua) + '">' + esc(r.ua) + '</td>' +
        '</tr>';
    }).join('') + '</tbody></table>';
}

/* ---------------- 状态码查询 ---------------- */
async function runStatusQuery() {
  const files = selectedFiles();
  if (!files.length) { alert('请至少勾选一个日志文件'); return; }
  const status = (document.getElementById('statusCode').value || '').trim();
  if (!status) { alert('请输入状态码'); return; }

  const matchMode = document.getElementById('statusMatchMode').value || 'exact';
  const urlFilter = (document.getElementById('statusUrlFilter').value || '').trim();
  const limit = document.getElementById('statusLimit').value || 500;
  const start = document.getElementById('startDate').value || '';
  const end = document.getElementById('endDate').value || '';

  const btn = document.getElementById('btnRun');
  const hint = document.getElementById('statusHint') || document.getElementById('statusHintGlobal');
  const hintEl = document.getElementById('statusHintGlobal');
  btn.disabled = true;
  const t0 = Date.now();
  try {
    const url = '/api/status?files=' + encodeURIComponent(files.join(',')) +
      '&status=' + encodeURIComponent(status) +
      '&matchMode=' + encodeURIComponent(matchMode) +
      '&url=' + encodeURIComponent(urlFilter) +
      '&limit=' + encodeURIComponent(limit) +
      '&start=' + encodeURIComponent(start) + '&end=' + encodeURIComponent(end);
    const r = await fetch(url);
    const j = await r.json();
    if (!j.ok) {
      document.getElementById('errorBox').innerHTML =
        '<div class="err">' + esc(j.error || '查询失败') + '</div>';
      return;
    }
    document.getElementById('errorBox').innerHTML = '';
    renderStatusQuery(j);
    document.querySelector('#view-status .hint').textContent =
      '查询完成，用时 ' + ((Date.now() - t0) / 1000).toFixed(1) + ' 秒，匹配 ' +
      j.count + ' 条 / 总行 ' + j.totalRows;
  } catch (e) {
    document.getElementById('errorBox').innerHTML = '<div class="err">' + esc(e.message) + '</div>';
  } finally {
    btn.disabled = false;
  }
}

function renderStatusQuery(d) {
  const s = d.stats;
  const pctOfTotal = d.totalRows ? (d.count * 100.0 / d.totalRows).toFixed(2) : 0;
  document.getElementById('statusKpis').innerHTML = [
    ['匹配请求数', d.count.toLocaleString(), d.count > 0 ? 'bad' : ''],
    ['占全部请求', pctOfTotal + '%', ''],
    ['独立 IP', d.uniqueIps.toLocaleString(), ''],
    ['平均耗时', s.avg + ' ms', ''],
    ['最大耗时', s.max + ' ms', ''],
    ['慢请求 (>3s)', s.slow.toLocaleString(), s.slow > 0 ? 'bad' : ''],
  ].map(function (x) {
    return '<div class="card-kpi"><div class="k">' + x[0] + '</div>' +
      '<div class="v ' + x[2] + '" style="font-size:20px">' + esc(String(x[1])) + '</div></div>';
  }).join('');

  // 全部状态码饼图
  chartPie('chart-st-all', '状态码', d.allStatus);

  // 错误组合 Top（横向柱）
  if (d.combo.length) {
    chartBarH('chart-st-combo', '组合', d.combo.slice(0, 15));
  } else {
    getChart('chart-st-combo').setOption({ title: { text: '无 substatus / win32 信息', left: 'center', top: 'middle',
      textStyle: { color: '#9aa5b1', fontSize: 13, fontWeight: 'normal' } } }, true);
  }

  // 按小时趋势：柱=数量，线=平均耗时
  const c = getChart('chart-st-hourly');
  const hourly = d.hourly;
  c.setOption({
    grid: { left: 55, right: 55, top: 30, bottom: 60 },
    tooltip: { trigger: 'axis' },
    legend: { top: 0, data: ['数量', '平均耗时ms'] },
    xAxis: { type: 'category', data: hourly.map(function (x) { return x.name; }),
             axisLabel: { fontSize: 11, rotate: hourly.length > 12 ? 40 : 0 } },
    yAxis: [
      { type: 'value', name: '次' },
      { type: 'value', name: 'ms', splitLine: { show: false } }
    ],
    series: [
      { name: '数量', type: 'bar', barMaxWidth: 22,
        itemStyle: { color: 'rgba(214,69,69,0.7)' },
        data: hourly.map(function (x) { return x.count; }) },
      { name: '平均耗时ms', type: 'line', yAxisIndex: 1, smooth: true, symbolSize: 5,
        itemStyle: { color: '#2f6fed' },
        data: hourly.map(function (x) { return x.avg; }) }
    ]
  }, true);
  c.resize();

  chartBarH('chart-st-url', 'URL', d.topUrls.slice(0, 12));
  chartBarH('chart-st-ip', 'IP', d.topIps.slice(0, 12));

  // UA 用表格风格横向柱
  chartBarH('chart-st-ua', 'UA', d.topUas.slice(0, 12).map(function (x) {
    return { name: x.name.length > 46 ? x.name.slice(0, 46) + '…' : x.name, value: x.value };
  }));

  renderStatusRecent(d.recent);
}

function renderStatusRecent(rows) {
  const box = document.getElementById('statusRecentTable');
  if (!rows.length) { box.innerHTML = '<div class="empty">没有匹配的请求</div>'; return; }
  box.innerHTML = '<table><thead><tr>' +
    '<th>#</th><th>时间</th><th>状态</th><th>子状态</th><th>win32</th>' +
    '<th>方法</th><th>URL</th><th>耗时(ms)</th><th>IP</th><th>UA</th>' +
    '</tr></thead><tbody>' +
    rows.map(function (r, i) {
      return '<tr>' +
        '<td>' + (i + 1) + '</td>' +
        '<td>' + esc(r.date + ' ' + r.time) + '</td>' +
        '<td>' + badge(r.status) + '</td>' +
        '<td>' + esc(r.substatus) + '</td>' +
        '<td>' + esc(r.win32) + '</td>' +
        '<td>' + esc(r.method) + '</td>' +
        '<td class="ell" title="' + esc(r.url) + '">' + esc(r.url) + '</td>' +
        '<td><b>' + (r.time_taken === '' ? '-' : r.time_taken) + '</b></td>' +
        '<td>' + esc(r.ip) + '</td>' +
        '<td class="ell" title="' + esc(r.ua) + '">' + esc(r.ua) + '</td>' +
        '</tr>';
    }).join('') + '</tbody></table>';
}

window.addEventListener('resize', function () {
  Object.keys(CHARTS).forEach(function (k) { CHARTS[k].resize(); });
});

loadFiles();
</script>
</body>
</html>
"""


if __name__ == '__main__':
    app.run(host='127.0.0.1', port=5000, debug=False)