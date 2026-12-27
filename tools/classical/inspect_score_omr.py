"""Read-only OMR probe report. Recognition completion is not timing accuracy."""
import argparse
import json
import zipfile
from collections import Counter
from pathlib import Path
from score_reader.omr import geometry, xml
from score_reader.sync import symbolic
from score_reader.storage import digest


def structure(archive, book):
    """Expose recognition evidence without repairing or reinterpreting the project."""
    pages = []
    for stub in book.findall('sheet'):
        number = int(stub.get('number'))
        name = f'sheet#{number}/sheet#{number}.xml'
        if name not in archive.namelist():
            continue
        root = xml(archive.read(name))
        picture, interline = root.find('picture'), root.find('scale/interline')
        row = {'page': number,
               'image': dict(picture.attrib) if picture is not None else {},
               'interline': dict(interline.attrib) if interline is not None else {},
               'empty_run_tables': [dict(t.attrib) for t in root.iter('run-table')
                                    if not t.findall('runs')], 'systems': []}
        for system in root.findall('.//system'):
            stacks = system.findall('stack')
            labels = Counter(s.get('id') for s in stacks)
            row['systems'].append({
                'id': system.get('id'), 'staves': len(system.findall('./part/staff')),
                'parts': len(system.findall('part')), 'regions': len(stacks),
                'duplicate_stack_labels': [label for label, count in labels.items() if count > 1],
                'stacks': [dict(s.attrib) for s in stacks]})
        pages.append(row)
    return {'logical_part_counts': [len(s.findall('logical-part')) for s in book.findall('score')],
            'pages': pages}


def inspect(project):
    project = Path(project)
    regions, issues = geometry(project)
    with zipfile.ZipFile(project) as archive:
        book = xml(archive.read('book.xml'))
        sheets = {int(s.get('number')): (s.findtext('steps') or '').split()
                  for s in book.findall('sheet') if s.findtext('steps')}
        evidence = structure(archive, book)
    report = {'project_sha256': digest(project), 'pages': sorted(sheets),
              'completed_pages': [p for p, steps in sheets.items() if 'PAGE' in steps],
              'failed_pages': [p for p, steps in sheets.items() if 'PAGE' not in steps],
              'regions': len(regions), 'recognized_regions': sum(m['recognized'] for m in regions),
              'issues': issues, 'exports': [], 'timing_accuracy_measured': False,
              'structure': evidence}
    for file in sorted(project.parent.glob(project.stem+'*.mxl')):
        row = {'file': file.name, 'sha256': digest(file)}
        try:
            data, occurrences, count = symbolic(file)
            row.update(measures=count, occurrences=len(occurrences), parts=len(data['parts']))
        except Exception as error:
            row['validation_error'] = str(error)
        report['exports'].append(row)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project', type=Path)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    report = inspect(args.project)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
    print(json.dumps({k: v for k, v in report.items() if k not in ('issues','project_sha256','structure')}, ensure_ascii=True))
