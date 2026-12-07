import 'package:flutter_test/flutter_test.dart';
import 'package:gallery_zone/features/assistant/assistant.dart';
import 'package:gallery_zone/features/coa/coa_pdf.dart';

void main() {
  test('the assistant finds the answer people mean, typos and all', () {
    String? q(String s) => findBestFaqMatch(s)?.question;
    expect(q('What is GalleryZone?'), 'What is GalleryZone?');
    expect(q('how long is delivery'), 'How long does delivery take?');
    expect(q('certficate of authenticity'), 'What is a Certificate of Authenticity (COA)?');
    expect(q('refund'), "What's the return / refund policy?");
    expect(q('can i resell my painting'), 'Can I resell an artwork I bought?');
    expect(findBestFaqMatch('best pizza in town'), isNull);
    expect(findBestFaqMatch('a'), isNull);
  });

  test('the certificate prints the chosen art form, without its region', () {
    expect(coaArtForm('Bihar: Madhubani (Mithila) Painting', 'Painting'), 'Madhubani (Mithila) Painting');
    expect(coaArtForm('Ukiyo-e', 'Painting'), 'Ukiyo-e');
    expect(coaArtForm(null, 'Painting'), 'Painting');
    expect(coaArtForm('other', 'Sculpture'), 'Sculpture');
  });
}
