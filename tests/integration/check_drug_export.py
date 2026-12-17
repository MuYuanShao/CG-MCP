"""读取测试导出的真实XLSX，校验其仅包含授权查询返回的白名单字段。"""
import json
import sys
import zipfile
import xml.etree.ElementTree as ET

ns = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
fields = ['id', 'hospitalDrugCode', 'genericName', 'tradeName', 'dosageForm', 'specification', 'manufacturer', 'approvalNo', 'productCategory', 'productCategoryLabel', 'specialFlags', 'enabled']
with zipfile.ZipFile(sys.argv[1]) as archive:
    shared = []
    if 'xl/sharedStrings.xml' in archive.namelist():
        shared = [''.join(x.itertext()) for x in ET.fromstring(archive.read('xl/sharedStrings.xml')).findall('s:si', ns)]
    sheet = ET.fromstring(archive.read('xl/worksheets/sheet1.xml'))
    assert not sheet.findall('.//s:f', ns), '导出出现公式'
    rows = []
    for row in sheet.findall('s:sheetData/s:row', ns):
        values = []
        for cell in row.findall('s:c', ns):
            raw = cell.find('s:v', ns)
            text = '' if raw is None else raw.text or ''
            if cell.get('t') == 's':
                text = shared[int(text)]
            elif cell.get('t') == 'inlineStr':
                text = ''.join(cell.find('s:is', ns).itertext())
            values.append(text)
        rows.append(values)
if sys.argv[2] == '-':
    expected = json.loads(sys.stdin.buffer.read())
else:
    with open(sys.argv[2], encoding='utf-8') as source:
        expected = json.load(source)
assert len(rows[0]) == len(fields), '导出列超出白名单'
assert len(rows) == len(expected) + 1, '导出记录数量与授权查询不一致'
for actual, record in zip(rows[1:], expected):
    wanted = ['' if record.get(field) is None else str(record[field]).lower() if isinstance(record[field], bool) else str(record[field]) for field in fields]
    assert actual == wanted, '导出内容与授权查询不一致'
print(f'PASS: XLSX列、全部{len(expected)}条授权资料及无公式检查通过')
