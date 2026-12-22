// A stand-in for PyTorch's libtorch_cpu.dylib (424 MB), for the packages Train Your Own uses (py/inkling.py).
//
// tml-renderers turns a chat into the tokens Inkling is trained on. Its compiled part looks up these functions by name when
// it loads, and calls them only for images and audio. Homecoming gives it text alone, so here each one only says it failed
// (a nonzero result, which tml-renderers raises as an error). scripts/training_packages.mjs builds this as
// libtorch_cpu.dylib beside the packages and checks that it loads; test/py/test_inkling.py checks the tokens. A new
// tml-renderers may ask for more names: it says which when it loads.
#include <stdint.h>

#define NOT_HERE(name) __attribute__((visibility("default"))) int32_t name(void) { return 1; }

NOT_HERE(aoti_torch_aten_full)
NOT_HERE(aoti_torch_aten_pad)
NOT_HERE(aoti_torch_aten_subtract_Tensor)
NOT_HERE(aoti_torch_copy_)
NOT_HERE(aoti_torch_delete_tensor_object)
NOT_HERE(aoti_torch_device_type_cpu)
NOT_HERE(aoti_torch_dtype_bfloat16)
NOT_HERE(aoti_torch_dtype_bool)
NOT_HERE(aoti_torch_dtype_complex64)
NOT_HERE(aoti_torch_dtype_float16)
NOT_HERE(aoti_torch_dtype_float32)
NOT_HERE(aoti_torch_dtype_float64)
NOT_HERE(aoti_torch_dtype_int16)
NOT_HERE(aoti_torch_dtype_int32)
NOT_HERE(aoti_torch_dtype_int64)
NOT_HERE(aoti_torch_dtype_int8)
NOT_HERE(aoti_torch_dtype_uint8)
NOT_HERE(aoti_torch_empty_strided)
NOT_HERE(aoti_torch_get_data_ptr)
NOT_HERE(aoti_torch_get_device_type)
NOT_HERE(aoti_torch_get_dim)
NOT_HERE(aoti_torch_get_dtype)
NOT_HERE(aoti_torch_get_numel)
NOT_HERE(aoti_torch_get_sizes)
NOT_HERE(aoti_torch_get_strides)
NOT_HERE(aoti_torch_is_contiguous)
NOT_HERE(aoti_torch_item_float64)
NOT_HERE(aoti_torch_item_int64)
NOT_HERE(aoti_torch_memory_format_contiguous_format)
NOT_HERE(aoti_torch_memory_format_preserve_format)
NOT_HERE(aoti_torch_new_tensor_handle)
NOT_HERE(aoti_torch_scalar_to_tensor_float32)
NOT_HERE(aoti_torch_scalar_to_tensor_float64)
NOT_HERE(torch_call_dispatcher)
NOT_HERE(torch_delete_list)
NOT_HERE(torch_list_push_back)
NOT_HERE(torch_new_list_reserve_size)
