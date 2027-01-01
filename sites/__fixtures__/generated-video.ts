import { gunzipSync } from "node:zlib";

// Original 5 s MP4 with sixty 720x1280 H.264 frames and a mono AAC pulse.
// This is a real container so admission, signing and recovery see the same bytes.
export const testVideo = new Uint8Array(gunzipSync(Buffer.from(
  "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" +
  "FWp0H+WWZzU1q+MSQ+oqq56HkY9vLHqQPbOSu/Dgh+eJfhsuV85qOLF4560bd5NTtacDxdyK/TOn32mdkIGHdrTmb1y0cPGS" +
  "KxUzaj7tdmbQ78ryj3+YHayeuGLpxmvkiL/9ZVHfpfO7tVmU+rRHmXBy7vKjfd8wB+2NnGJYw/AjCx7Noh/NMj5MNNY2+NfO" +
  "mvbIoMPbL/BfdH5El3/u1q79690BZ8Nic7yqrGs+H7w6+PaGu8fK+Ic+0/9V+qatrOPxzscO9xt3bODmqRF3LHPKSwOzTm0e" +
  "nB3uPXTpu3rf4QUVVOqXPY3Vpmfbrm79OvXQJtP9bxbeXHsSv8udf1Z0Zkbp48So28R445yT+28stF6s+vDCpDMxZMKEeUcm" +
  "jPrzyBNjUncd0idbvvKf13YBdXLWtafmypnD7r9nZatnPr5nttVtXhb/UaLfvct+Vy59XXVx8vZdDktVpsN2/U7Rzp1vT/+M" +
  "L6vYs/vtzcf35R/dUfhZXp+2Pa+3txSWaZYKfSLDAxYOTSHD29JrtX/UtM8sLF+33BAZqPXqXqSODGUifOdO8/14dvKaI8cr" +
  "xqf3rCLoMe/k3F4TcSJ+b23yl4aJus/xok8OTr+1Y0bh2ZI4syPk1OWQ6iVlCVinj8OXTUw+47d6bGT3UTp4dY2Ym1VeOroA" +
  "m2TcZarn1hVgs/zqEic8gcd0qxuVb9XHrKzftlCuv//Zuunq1uFXpoytmjzU+dYr3XfkQOWhA/WHSuuTltWLBS7frVXiuyud" +
  "flvyRot+e+qT8w2qunb/mNmVGrz78oZBz9eyF36/89bkBZmOblXCxcPG92/P7jU/pfzukktJ+4dx7d7c2aO/t8P/Yse23/jU" +
  "zOFMJcN7tx+jXfeOqjbmSV2rDx5FnKHw1KOPYtfPJsuN448u3ac+0yv/amDqqoyAqRZ2s2n38P1rW53qrV7pO67OGQwlUS0E" +
  "TbUraEpiHC0mn6K414vrkndbss+P6acks+X0UyIqSz9FuYqusEnN5YrST8nuFizZeJQ9Ciz599e05HnllqxXYMknCi1Z/XqW" +
  "LO6uLJETyixZnKiw3mgVWdOl4hDFliwmFapJORTUbbeKAQ3Nv0AC7zVZcr5yNX+Jyu1RzdqfvXLjiir3iwlaoSVbTtJNoROl" +
  "IHRiFIZO3OtZsuVcqSRPNh3ldXNlogc1kw4qzJNN2/9subK3qajCrWJs8yqqnjcZ8pxyLX9o0Ugy/gtdhUZwhBsAAA==",
  "base64"
)));
