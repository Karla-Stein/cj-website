"""Person mask for the hero's depth effect, made locally with macOS Vision.

Nothing is uploaded anywhere. White = people (near), black = background (far),
same size as the photo.

    python3 -m venv .venv-tools                                  # first time
    .venv-tools/bin/pip install pyobjc-framework-Vision pyobjc-framework-Quartz
    .venv-tools/bin/python scripts/hero_mask.py \\
        assets-src/cj-hero.jpg assets-src/cj-hero-mask.png
"""

import sys

import Quartz
import Vision
from Foundation import NSURL


def load(path):
    url = NSURL.fileURLWithPath_(path)
    source = Quartz.CGImageSourceCreateWithURL(url, None)
    if source is None:
        sys.exit(f"Can't read {path}")
    return Quartz.CGImageSourceCreateImageAtIndex(source, 0, None)


def person_mask(photo):
    request = Vision.VNGeneratePersonSegmentationRequest.alloc()
    request = request.initWithCompletionHandler_(None)
    request.setQualityLevel_(
        Vision.VNGeneratePersonSegmentationRequestQualityLevelAccurate
    )
    request.setOutputPixelFormat_(Quartz.kCVPixelFormatType_OneComponent8)
    handler = Vision.VNImageRequestHandler.alloc().initWithCGImage_options_(
        photo, None
    )
    ok, error = handler.performRequests_error_([request], None)
    if not ok or not request.results():
        sys.exit(f"No person found in the photo ({error})")
    return request.results()[0].pixelBuffer()


def save_scaled(mask, width, height, path):
    small = Quartz.CIImage.imageWithCVPixelBuffer_(mask)
    extent = small.extent()
    scaled = small.imageByApplyingTransform_(
        Quartz.CGAffineTransformMakeScale(
            width / extent.size.width, height / extent.size.height
        )
    )
    context = Quartz.CIContext.contextWithOptions_(None)
    write_png = getattr(
        context,
        "writePNGRepresentationOfImage_toURL_format_colorSpace_options_error_",
    )
    ok, error = write_png(
        scaled,
        NSURL.fileURLWithPath_(path),
        Quartz.kCIFormatL8,
        Quartz.CGColorSpaceCreateDeviceGray(),
        None,
        None,
    )
    if not ok:
        sys.exit(f"Couldn't write {path}: {error}")


def main():
    if len(sys.argv) != 3:
        sys.exit("usage: hero_mask.py <photo> <mask.png>")
    photo = load(sys.argv[1])
    width = Quartz.CGImageGetWidth(photo)
    height = Quartz.CGImageGetHeight(photo)
    save_scaled(person_mask(photo), width, height, sys.argv[2])
    print(f"Mask written: {sys.argv[2]} ({width}×{height})")


if __name__ == "__main__":
    main()
