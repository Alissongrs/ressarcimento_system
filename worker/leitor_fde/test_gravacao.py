"""python -m unittest discover -s worker/leitor_fde  (sem banco, sem PDF)"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from leitor_fde.gravacao import anteriores, diferencas, igual  # noqa: E402
from leitor_fde.rotina import primeira_fatura  # noqa: E402
from leitor_fde.trava import unidade  # noqa: E402


class Gravacao(unittest.TestCase):
    def test_igual(self):
        self.assertTrue(igual('kwh_total', 29472.53, '29472.0'))
        self.assertFalse(igual('kwh_total', 29.4, '294'))
        self.assertFalse(igual('valor_total_fatura', 10.0, '0'))
        self.assertTrue(igual('numero_medidor', '0012345678', '12345678'))
        self.assertFalse(igual('data_vencimento', '2026-10-05', None))

    def test_unidade_enel(self):
        r = {'ucs': ['MTE0004120', '200008768466']}
        self.assertEqual(unidade(r, 'MTE0004120', '')[0], '200008768466')
        self.assertEqual(unidade(r, '200008768466', ''), ('200008768466', 'mantida'))
        self.assertEqual(anteriores(None, 'MTE0004120'), 'MTE0004120')
        self.assertEqual(anteriores('110446933', '110446933'), '110446933')
        self.assertIsNone(anteriores(None, 'W0002909034'))

    def test_diferencas(self):
        g = {'numero_instalacao': 'MTE0004120', 'ucs_anteriores': None, 'kwh_total': 294, 'mes_referencia': '2026-08-01'}
        d = diferencas(g, {'kwh_total': 29.4, 'mes_referencia': '2026-09-01'}, ('200008768466', 'trocada'))
        self.assertEqual(d, {'kwh_total': 29.4, 'numero_instalacao': '200008768466', 'ucs_anteriores': 'MTE0004120'})

    def test_portal(self):
        h = "<div data-src='https://storage.googleapis.com/a/C.pdf'>2º Fatura</div><div data-src='https://storage.googleapis.com/a/B.pdf?g=1'>1º Fatura</div>"
        self.assertEqual(primeira_fatura(h), 'https://storage.googleapis.com/a/B.pdf?g=1')
        self.assertIsNone(primeira_fatura("<div data-src='https://outro.com/B.pdf'>1º Fatura</div>"))


if __name__ == '__main__':
    unittest.main()
