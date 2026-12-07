#import "Gzip.h"
#import <zlib.h>

NSData *BRSDecompressGzip(NSData *data, NSError **error) {
    if (data.length == 0) return data;
    z_stream stream = {0};
    stream.next_in = (Bytef *)data.bytes;
    stream.avail_in = (uInt)data.length;
    int status = inflateInit2(&stream, 16 + MAX_WBITS);
    if (status != Z_OK) {
        if (error) *error = [NSError errorWithDomain:@"ReadTheBible.Gzip" code:status userInfo:nil];
        return nil;
    }

    NSMutableData *output = [NSMutableData dataWithLength:data.length * 3];
    do {
        if (stream.total_out >= output.length) output.length += data.length * 2;
        stream.next_out = (Bytef *)output.mutableBytes + stream.total_out;
        stream.avail_out = (uInt)(output.length - stream.total_out);
        status = inflate(&stream, Z_SYNC_FLUSH);
    } while (status == Z_OK);

    inflateEnd(&stream);
    if (status != Z_STREAM_END) {
        if (error) *error = [NSError errorWithDomain:@"ReadTheBible.Gzip" code:status userInfo:nil];
        return nil;
    }
    output.length = stream.total_out;
    return output;
}
