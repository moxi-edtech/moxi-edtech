import { StyleSheet } from '@react-pdf/renderer'

export const medStyles = StyleSheet.create({
  page: {
    padding: 30,
    fontSize: 9,
    fontFamily: 'Helvetica',
    backgroundColor: '#fff',
  },
  table: {
    width: '100%',
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderColor: '#000',
  },
  row: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderColor: '#000',
    minHeight: 18,
    alignItems: 'center',
  },
  headerRow: {
    backgroundColor: '#e5e7eb',
    fontWeight: 'bold',
  },
  cell: {
    borderRightWidth: 1,
    borderColor: '#000',
    padding: 2,
    textAlign: 'center',
    fontSize: 8,
  },
  cellLeft: {
    textAlign: 'left',
    paddingLeft: 4,
  },
  redText: { color: '#dc2626' },
  bold: { fontWeight: 'bold' },
  watermark: {
    position: 'absolute',
    top: 200,
    left: 150,
    opacity: 0.05,
    transform: 'rotate(-45deg)',
    fontSize: 120,
    fontWeight: 'bold',
    color: '#000',
    zIndex: -1,
  },
})
