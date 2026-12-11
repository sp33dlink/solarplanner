#!/usr/bin/env python3
"""Lokaler Dev-Server für den Solarplaner: wie `python3 -m http.server`, aber ohne Browser-Cache,
damit nach Code-Änderungen ein normales Neuladen reicht.
Zusätzlich: Proxy GET /api/pvgis/MRcalc?… → PVGIS (die API sendet keinen CORS-Header)."""
import http.server, sys, json, urllib.request, urllib.error, urllib.parse

PVGIS_URL = 'https://re.jrc.ec.europa.eu/api/v5_3/MRcalc'
ERLAUBTE_PARAMS = {'lat', 'lon', 'horirrad', 'd2g', 'avtemp', 'outputformat', 'startyear', 'endyear'}

class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, must-revalidate')
        super().end_headers()

    def _json(self, status, body):
        if not isinstance(body, bytes):
            body = json.dumps(body).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlsplit(self.path)
        if u.path == '/api/pvgis/MRcalc':
            return self._proxy_pvgis(u.query)
        if u.path.startswith('/api/'):
            return self._json(404, {'message': 'Unbekannter API-Pfad'})
        return super().do_GET()

    def _proxy_pvgis(self, query):
        # Nur erlaubte Parameter weiterreichen
        params = [(k, v) for k, v in urllib.parse.parse_qsl(query) if k in ERLAUBTE_PARAMS]
        url = PVGIS_URL + '?' + urllib.parse.urlencode(params)
        req = urllib.request.Request(url, headers={'User-Agent': 'solarplanner-dev-proxy'})
        try:
            with urllib.request.urlopen(req, timeout=40) as r:
                return self._json(r.status, r.read())
        except urllib.error.HTTPError as e:
            return self._json(e.code, e.read())
        except Exception as e:
            return self._json(502, {'message': 'PVGIS nicht erreichbar: %s' % e})

port = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
http.server.ThreadingHTTPServer(('', port), NoCacheHandler).serve_forever()
